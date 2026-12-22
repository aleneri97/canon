import { existsSync } from 'node:fs';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { capabilitiesFor, loadCatalog, universalCapabilities, withAutoModules } from './catalog.ts';
import { baseAnswers } from './commands.ts';
import {
  DEFAULT_RECIPE,
  ENGINE_DIR,
  ENGINE_SOURCES,
  ERROR_CODE,
  FILE,
  FINGERPRINT_INPUTS,
  FLAG,
  INDENT,
  MATRIX_CASE_TIMEOUT_MS,
  MATRIX_DIR,
  MATRIX_STEP,
  SYMBOL,
  TOPOLOGY,
} from './constants.ts';
import { buildContexts } from './contexts.ts';
import { CanonError, formatJson, render, today, ui } from './core.ts';
import type { Checker, LoggedRunner } from './engine.ts';
import { atRevision, ensureDestination, removeFiles, runCheck, runLogged, writeCatalogFiles } from './engine.ts';
import { engineDigest } from './engine-digest.ts';
import { logOf, modulesInstalling, reasonFrom, versionChanges } from './failure-report.ts';
import { fingerprinter } from './fingerprint.ts';
import type { CaseResult, MatrixCase, MatrixResults, RecipeBase } from './matrix.ts';
import { loadMatrixSpec, loadResults, matrixCases, mergeResults } from './matrix.ts';
import { messages } from './messages.ts';
import type { CanonModule, Recipe } from './modules.ts';
import { loadModules, loadRecipes, resolveSelection } from './modules.ts';
import { loadVersions } from './versions.ts';

export type MatrixOptions = {
  only?: string;
  // Exactly these cases, by id: what `canon refresh --verify` asks for.
  ids?: string[];
  // Only the cases that never ran, failed, or were built from something that has changed since they ran.
  changed?: boolean;
  // Only the cases, not the closing table: the caller prints its own summary.
  quiet?: boolean;
  jobs: number;
  keep: boolean;
  // A folder name that keeps one run apart from the next; the caller decides so a test can fix it.
  stamp: string;
  exec?: LoggedRunner;
  probe?: Checker;
};

export type MatrixRun = { cases: MatrixCase[]; results: Record<string, CaseResult>; runDir: string };

// The engine running now creates every case, whichever catalog it reads.
const CANON_BIN = fileURLToPath(new URL(`./canon${extname(import.meta.url)}`, import.meta.url));

export function parseJobs(text: string): number {
  const jobs = Number(text);
  if (!Number.isInteger(jobs) || jobs <= 0) {
    throw new CanonError(ERROR_CODE.ARG_INVALID, messages.matrix.invalidJobs(text));
  }
  return jobs;
}

// What resolved on the day: without it, evidence for a module cannot be told stale after a version moves.
export function versionSnapshot(canonRoot: string): Record<string, string> {
  const manifest = loadVersions(canonRoot);
  return {
    node: manifest.runtime.node?.resolved ?? '',
    [manifest.packageManager.name]: manifest.packageManager.resolved,
    ...Object.fromEntries(Object.entries(manifest.packages).map(([name, entry]) => [name, entry.resolved])),
  };
}

export function canonState(canonRoot: string, probe: Checker): { commit: string; dirty: boolean } {
  const commit = probe(['git', '-C', canonRoot, 'rev-parse', '--short', 'HEAD']);
  const status = probe(['git', '-C', canonRoot, 'status', '--porcelain']);
  return { commit: commit.ok ? commit.output.trim() : '', dirty: !status.ok || status.output.trim() !== '' };
}

// `canon create` for one case, in its own folder of the run.
export async function createCase(
  canonRoot: string,
  runDir: string,
  entry: MatrixCase,
  exec: LoggedRunner,
): Promise<boolean> {
  const code = await exec(
    runDir,
    [
      process.execPath,
      CANON_BIN,
      'create',
      entry.id,
      FLAG.modules,
      entry.modules.join(','),
      FLAG.rigor,
      entry.rigor,
      ...(entry.topology === TOPOLOGY.singleApp ? [] : [FLAG.topology, entry.topology]),
      FLAG.catalog,
      canonRoot,
    ],
    join(runDir, `${entry.id}.${MATRIX_STEP.create}.log`),
    MATRIX_CASE_TIMEOUT_MS,
  );
  return code === 0;
}

async function runCase(
  canonRoot: string,
  runDir: string,
  entry: MatrixCase,
  options: MatrixOptions,
  exec: LoggedRunner,
  exclusively: Exclusively,
): Promise<{ passed: boolean; failedStep?: string }> {
  if (!(await createCase(canonRoot, runDir, entry, exec))) return { passed: false, failedStep: MATRIX_STEP.create };

  const verified = await exec(
    join(runDir, entry.id),
    ['pnpm', 'run', 'verify'],
    join(runDir, `${entry.id}.${MATRIX_STEP.verify}.log`),
    MATRIX_CASE_TIMEOUT_MS,
  );
  if (verified !== 0) return { passed: false, failedStep: MATRIX_STEP.verify };

  // What `verify` cannot see: each module may name commands that show it works (Storybook building).
  // Only here does a case take the host's fixed ports (a database stack), so only the proofs wait in line.
  const proofs = placedCommands(canonRoot, entry, (module) => module.proof ?? []);
  const resources = entry.modules.flatMap((id) => loadModules(canonRoot).get(id)?.exclusive ?? []);
  const proved = await exclusively(resources, async () => {
    for (const [index, proof] of proofs.entries()) {
      const code = await exec(
        proof.appDir === '' ? join(runDir, entry.id) : join(runDir, entry.id, proof.appDir),
        proof.argv,
        join(runDir, `${entry.id}.${MATRIX_STEP.proof}-${index + 1}.log`),
        MATRIX_CASE_TIMEOUT_MS,
      );
      if (code !== 0) return false;
    }
    return true;
  });
  if (!proved) return { passed: false, failedStep: MATRIX_STEP.proof };

  // A passing Angular project is hundreds of megabytes; the log and the result are what is worth keeping.
  if (!options.keep) removeFiles(runDir, [entry.id]);
  return { passed: true };
}

// The same rendering `create` uses, so `{{packageManager}}` means what it meant in the project. In a monorepo a command
// runs inside each app the module landed in (the smoke in `apps/api`, Storybook in `apps/web`).
export function placedCommands(
  canonRoot: string,
  entry: MatrixCase,
  commandsOf: (module: CanonModule) => string[][],
): { argv: string[]; appDir: string }[] {
  const catalog = loadModules(canonRoot);
  const values = baseAnswers(canonRoot, entry.id);
  const ids = withAutoModules(entry.modules, catalog, entry.rigor, entry.topology);
  const universal = universalCapabilities(entry.rigor, entry.topology);
  const modules = resolveSelection(ids, catalog, universal, entry.topology);
  const { root, apps } = buildContexts(
    modules,
    entry.topology,
    entry.id,
    capabilitiesFor(modules, entry.rigor),
    universal,
  );
  const places = apps.length === 0 ? [root] : apps;

  return modules.flatMap((module) =>
    commandsOf(module).flatMap((argv) =>
      places
        .filter((place) => place.modules.some((placed) => placed.id === module.id))
        .map((place) => ({ argv: argv.map((part) => render(part, values)), appDir: place.appDir })),
    ),
  );
}

// A catalog that carries its engine (canon's own repo) is fingerprinted with that engine, at any of its commits; any
// other catalog, with the engine that is running.
const carriesEngine = (canonRoot: string): boolean => existsSync(join(canonRoot, ENGINE_DIR));

// The fingerprint every case has today, computed once for the catalog as it is on disk.
export function currentFingerprints(canonRoot: string, cases: MatrixCase[]): Map<string, string> {
  const engine = engineDigest(carriesEngine(canonRoot) ? join(canonRoot, ENGINE_DIR) : ENGINE_SOURCES);
  const fingerprint = fingerprinter(loadModules(canonRoot), loadVersions(canonRoot), engine);
  return new Map(cases.map((entry) => [entry.id, fingerprint(entry)]));
}

// The fingerprints the cases would have had at a commit, computed by today's rules. A case the catalog of then could
// not build (a module that did not exist yet) has none. Only a catalog that carries its engine can be rebuilt as it
// was: anywhere else, a case whose fingerprint moved simply runs again.
function fingerprintsAt(canonRoot: string, commit: string, cases: MatrixCase[]): Map<string, string> {
  if (!carriesEngine(canonRoot)) return new Map();
  return (
    atRevision(canonRoot, commit, FINGERPRINT_INPUTS, (tree) => {
      const fingerprint = fingerprinter(loadModules(tree), loadVersions(tree), engineDigest(join(tree, ENGINE_DIR)));
      return new Map(
        cases.flatMap((entry): [string, string][] => {
          try {
            return [[entry.id, fingerprint(entry)]];
          } catch {
            return [];
          }
        }),
      );
    }) ?? new Map()
  );
}

const sameCase = (before: CaseResult, entry: MatrixCase): boolean =>
  JSON.stringify([before.modules, before.rigor, before.topology]) ===
  JSON.stringify([entry.modules, entry.rigor, entry.topology]);

// A case needs running again when it has no result, it failed, or what it is built from changed since it ran. The
// stored fingerprint answers that quickly; when it differs, the case is compared with the commit it ran at, so a
// change in how fingerprints are computed (or in something they leave out) does not throw passing evidence away.
export function changedCases(canonRoot: string, cases: MatrixCase[]): MatrixCase[] {
  const previous = loadResults(canonRoot).results;
  const now = currentFingerprints(canonRoot, cases);
  const moved = cases.filter((entry) => {
    const before = previous[entry.id];
    return before === undefined || !before.passed || before.fingerprint !== now.get(entry.id);
  });
  const byCommit = new Map<string, MatrixCase[]>();
  for (const entry of moved) {
    const before = previous[entry.id];
    if (before === undefined || !before.passed || before.canon.dirty || !sameCase(before, entry)) continue;
    byCommit.set(before.canon.commit, [...(byCommit.get(before.canon.commit) ?? []), entry]);
  }
  const unchanged = new Set<string>();
  for (const [commit, entries] of byCommit) {
    const then = fingerprintsAt(canonRoot, commit, entries);
    for (const entry of entries) if (then.get(entry.id) === now.get(entry.id)) unchanged.add(entry.id);
  }
  return moved.filter((entry) => !unchanged.has(entry.id));
}

const recipeBase = (recipe: Recipe): RecipeBase => ({
  id: recipe.id,
  modules: recipe.modules,
  topology: recipe.topology,
  ...(recipe.rigor === undefined ? {} : { rigor: recipe.rigor }),
});

export function selectCases(
  canonRoot: string,
  only: string | undefined,
  ids?: string[],
  changed = false,
): MatrixCase[] {
  const catalog = loadModules(canonRoot);
  const recipes = loadRecipes(canonRoot);
  const spec = loadMatrixSpec(canonRoot);
  // An entry that starts from a recipe that does not exist would silently start from the default's modules.
  for (const entry of [...spec.extra, ...spec.pairs]) {
    if (entry.base !== undefined && !recipes.has(entry.base)) {
      throw new CanonError(ERROR_CODE.MATRIX_INVALID, messages.matrix.unknownBase(entry.base));
    }
  }
  const cases = matrixCases({
    categories: loadCatalog(canonRoot),
    catalog,
    base: recipes.get(DEFAULT_RECIPE)?.modules ?? [],
    baseTopology: recipes.get(DEFAULT_RECIPE)?.topology ?? TOPOLOGY.singleApp,
    others: spec.bases.map((id) => {
      const recipe = recipes.get(id);
      if (recipe === undefined) throw new CanonError(ERROR_CODE.MATRIX_INVALID, messages.matrix.unknownBase(id));
      return recipeBase(recipe);
    }),
    recipes: [...recipes.values()].filter((recipe) => recipe.id !== DEFAULT_RECIPE).map(recipeBase),
    spec,
  });

  if (ids !== undefined) {
    const unknown = ids.filter((id) => !cases.some((entry) => entry.id === id));
    if (unknown.length > 0) throw new CanonError(ERROR_CODE.ARG_INVALID, messages.matrix.unknownCases(unknown));
    return cases.filter((entry) => ids.includes(entry.id));
  }
  if (only === undefined) return changed ? changedCases(canonRoot, cases) : cases;
  if (!catalog.has(only)) throw new CanonError(ERROR_CODE.ARG_INVALID, messages.matrix.unknownOnly(only));
  const chosen = cases.filter((entry) => entry.modules.includes(only));
  if (chosen.length === 0) throw new CanonError(ERROR_CODE.ARG_INVALID, messages.matrix.noCases(only));
  return changed ? changedCases(canonRoot, chosen) : chosen;
}

// Waiting in line per resource, always in the same order, so cases that share several never wait on each other in a circle.
export type Exclusively = <T>(names: string[], run: () => Promise<T>) => Promise<T>;

export function lockFor(): Exclusively {
  const tails = new Map<string, Promise<void>>();
  return async (names, run) => {
    const releases: (() => void)[] = [];
    for (const name of [...new Set(names)].sort()) {
      const before = tails.get(name) ?? Promise.resolve();
      const gate = Promise.withResolvers<void>();
      tails.set(name, gate.promise);
      await before;
      releases.push(gate.resolve);
    }
    try {
      return await run();
    } finally {
      for (const release of releases) release();
    }
  };
}

export async function runMatrix(canonRoot: string, options: MatrixOptions): Promise<MatrixRun> {
  const cases = selectCases(canonRoot, options.only, options.ids, options.changed === true);
  const runDir = join(canonRoot, MATRIX_DIR, options.stamp);
  const exec = options.exec ?? runLogged;
  const versions = versionSnapshot(canonRoot);
  const state = canonState(canonRoot, options.probe ?? runCheck);
  const results: Record<string, CaseResult> = {};
  const fingerprints = currentFingerprints(canonRoot, cases);
  const exclusively = lockFor();
  const previous = loadResults(canonRoot);

  if (cases.length === 0) {
    ui.say();
    ui.say(`${INDENT}${messages.matrix.nothingChanged}`);
    ui.say();
    return { cases, results, runDir };
  }

  ensureDestination(runDir);
  ui.say();
  ui.say(`${INDENT}${ui.dim(messages.matrix.header(cases.length, runDir))}`);

  // A fixed number of workers pulling from one queue: each case is its own project, so they share nothing.
  const queue = [...cases];
  const worker = async (): Promise<void> => {
    for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
      const started = Date.now();
      const outcome = await runCase(canonRoot, runDir, next, options, exec, exclusively);
      results[next.id] = {
        kind: next.kind,
        modules: next.modules,
        rigor: next.rigor,
        topology: next.topology,
        passed: outcome.passed,
        ...(outcome.failedStep === undefined ? {} : { failedStep: outcome.failedStep }),
        at: today(),
        canon: state,
        versions,
        ...(fingerprints.has(next.id) ? { fingerprint: fingerprints.get(next.id) } : {}),
      };
      const line = messages.matrix.caseDone(
        next.id,
        outcome.passed,
        outcome.failedStep,
        Math.round((Date.now() - started) / 1000),
      );
      ui.say(`${INDENT}${outcome.passed ? ui.ok(SYMBOL.check) : ui.bad(SYMBOL.cross)} ${line}`);
    }
  };
  await Promise.all(Array.from({ length: Math.min(options.jobs, cases.length) }, worker));

  const merged: MatrixResults = mergeResults(
    loadResults(canonRoot),
    results,
    options.only === undefined && options.ids === undefined && options.changed !== true,
  );
  writeCatalogFiles(canonRoot, [{ path: FILE.matrixResults, content: formatJson(merged) }]);

  if (options.quiet !== true) printTable(cases, results, runDir, previous, canonRoot);
  return { cases, results, runDir };
}

const SHOWN_CHANGES = 8;

// Where to start reading a failed case: its first error, what moved in versions.json since the case last ran, and
// the modules of the case that install what moved.
function printReport(
  entry: MatrixCase,
  result: CaseResult,
  runDir: string,
  before: CaseResult | undefined,
  canonRoot: string,
): void {
  const { report } = messages.matrix;
  const step = result.failedStep ?? MATRIX_STEP.create;
  const say = (line: string): void => ui.say(`${INDENT}${INDENT}${line}`);
  ui.say(`${INDENT}${ui.bold(entry.id)}  ${ui.dim(step)}`);
  say(`${report.firstError}  ${reasonFrom(logOf(runDir, entry.id, step))}`);
  if (before === undefined) {
    say(ui.dim(report.neverRan));
    return;
  }
  const changed = versionChanges(before.versions, result.versions);
  if (changed.length === 0) {
    say(ui.dim(report.sameVersions(before.at, before.passed)));
    return;
  }
  const shown = changed.slice(0, SHOWN_CHANGES).map((change) => report.change(change.name, change.from, change.to));
  const more = changed.length - shown.length;
  say(`${report.changed(before.at, before.passed)}  ${shown.join(', ')}${more > 0 ? `, ${report.more(more)}` : ''}`);
  const touching = modulesInstalling(entry.modules, loadModules(canonRoot), loadVersions(canonRoot), changed);
  if (touching.length > 0) say(`${report.modules}  ${touching.join(', ')}`);
}

function printTable(
  cases: MatrixCase[],
  results: Record<string, CaseResult>,
  runDir: string,
  previous: MatrixResults,
  canonRoot: string,
): void {
  const passed = cases.filter((entry) => results[entry.id]?.passed === true).length;
  const width = Math.max(...cases.map((entry) => entry.id.length));

  ui.say();
  for (const entry of cases) {
    const result = results[entry.id];
    if (result === undefined || result.passed) continue;
    const log = `${runDir}/${entry.id}.${result.failedStep ?? MATRIX_STEP.create}.log`;
    ui.say(`${INDENT}${ui.bad(entry.id.padEnd(width))}${INDENT}${result.failedStep ?? ''}${INDENT}${ui.dim(log)}`);
  }
  const failed = cases.filter((entry) => results[entry.id]?.passed === false).map((entry) => entry.id);
  if (failed.length > 0) {
    ui.say();
    for (const entry of cases) {
      const result = results[entry.id];
      if (result !== undefined && !result.passed) {
        printReport(entry, result, runDir, previous.results[entry.id], canonRoot);
      }
    }
    ui.say();
    ui.say(`${INDENT}${ui.dim(messages.matrix.repeat(failed))}`);
  }
  ui.say();
  ui.say(`${INDENT}${ui.bold(messages.matrix.summary(passed, cases.length))}`);
  ui.say(`${INDENT}${ui.dim(messages.matrix.written(FILE.matrixResults))}`);
  ui.say();
}
