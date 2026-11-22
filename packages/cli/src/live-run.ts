import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  ENCODING,
  ERROR_CODE,
  FILE,
  INDENT,
  MATRIX_CASE_TIMEOUT_MS,
  MATRIX_DIR,
  MATRIX_STEP,
  SYMBOL,
} from './constants.ts';
import { CanonError, formatJson, today, ui } from './core.ts';
import type { Checker, LoggedRunner } from './engine.ts';
import { ensureDestination, removeFiles, runCheck, runLogged, writeCatalogFiles } from './engine.ts';
import type { MatrixCase } from './matrix.ts';
import { canonState, createCase, placedCommands, selectCases, versionSnapshot } from './matrix-run.ts';
import { messages } from './messages.ts';
import { loadModules } from './modules.ts';

export type LiveEntry = { module: string; name: string; case: string; env: string[]; run: string[] };

export type LiveResult = {
  case: string;
  passed: boolean;
  failedStep?: string;
  at: string;
  canon: { commit: string; dirty: boolean };
  versions: Record<string, string>;
};

export type LiveResults = { schemaVersion: 1; results: Record<string, LiveResult> };

export type LiveOutcome = {
  id: string;
  status: 'passed' | 'failed' | 'skipped';
  failedStep?: string;
  missing: string[];
};

export type LiveOptions = {
  // One module's proofs; without it, every proof the catalog declares.
  only?: string;
  keep: boolean;
  stamp: string;
  // Where the variables come from: the process's, in a real run.
  env: NodeJS.ProcessEnv;
  exec?: LoggedRunner;
  probe?: Checker;
};

export const liveId = (entry: Pick<LiveEntry, 'module' | 'name'>): string => `${entry.module}/${entry.name}`;

export function liveEntries(canonRoot: string, only?: string): LiveEntry[] {
  const catalog = loadModules(canonRoot);
  if (only !== undefined && !catalog.has(only)) {
    throw new CanonError(ERROR_CODE.ARG_INVALID, messages.matrix.live.unknownModule(only));
  }
  return [...catalog.values()]
    .filter((module) => only === undefined || module.id === only)
    .flatMap((module) => (module.live ?? []).map((proof) => ({ module: module.id, ...proof })))
    .sort((a, b) => liveId(a).localeCompare(liveId(b)));
}

// A variable that is set but empty counts as missing: an exported placeholder is not a key.
export const missingEnv = (entry: LiveEntry, env: NodeJS.ProcessEnv): string[] =>
  entry.env.filter((name) => (env[name] ?? '') === '');

export function loadLiveResults(canonRoot: string): LiveResults {
  const path = join(canonRoot, FILE.liveResults);
  if (!existsSync(path)) return { schemaVersion: 1, results: {} };
  const raw: unknown = JSON.parse(readFileSync(path, ENCODING));
  const results = typeof raw === 'object' && raw !== null ? (raw as { results?: unknown }).results : undefined;
  if (typeof results !== 'object' || results === null) {
    throw new CanonError(ERROR_CODE.MATRIX_INVALID, messages.matrix.live.invalid(path, 'it has no "results"'));
  }
  return { schemaVersion: 1, results: results as Record<string, LiveResult> };
}

// What can be wrong without any account: the case must exist and must include the module that declares the proof.
function caseOf(canonRoot: string, entry: LiveEntry): MatrixCase {
  const found = selectCases(canonRoot, undefined, [entry.case])[0];
  if (found === undefined || !found.modules.includes(entry.module)) {
    throw new CanonError(
      ERROR_CODE.MATRIX_INVALID,
      messages.matrix.live.notInCase(entry.module, entry.name, entry.case),
    );
  }
  return found;
}

async function runOne(
  canonRoot: string,
  runDir: string,
  entry: LiveEntry,
  matrixCase: MatrixCase,
  options: LiveOptions,
  exec: LoggedRunner,
): Promise<{ passed: boolean; failedStep?: string }> {
  if (!(await createCase(canonRoot, runDir, matrixCase, exec)))
    return { passed: false, failedStep: MATRIX_STEP.create };

  const commands = placedCommands(canonRoot, matrixCase, (module) => (module.id === entry.module ? [entry.run] : []));
  // Only the proof sees its keys: the create above installs hundreds of packages and has no use for them.
  const keys = Object.fromEntries(entry.env.map((name) => [name, options.env[name] ?? '']));
  for (const [index, command] of commands.entries()) {
    const code = await exec(
      command.appDir === '' ? join(runDir, matrixCase.id) : join(runDir, matrixCase.id, command.appDir),
      command.argv,
      join(runDir, `${entry.module}.${entry.name}.${MATRIX_STEP.live}-${index + 1}.log`),
      MATRIX_CASE_TIMEOUT_MS,
      keys,
    );
    if (code !== 0) return { passed: false, failedStep: MATRIX_STEP.live };
  }
  if (!options.keep) removeFiles(runDir, [matrixCase.id]);
  return { passed: true };
}

// One proof at a time, in order. A proof whose variables are not all set is skipped with the names it lacks, and leaves no
// evidence: only what ran is written, and never a value, so the file can be committed.
export async function runLive(canonRoot: string, options: LiveOptions): Promise<LiveOutcome[]> {
  const entries = liveEntries(canonRoot, options.only);
  const cases = new Map(entries.map((entry) => [liveId(entry), caseOf(canonRoot, entry)]));
  const runDir = join(canonRoot, MATRIX_DIR, options.stamp);
  const exec = options.exec ?? runLogged;
  const outcomes: LiveOutcome[] = [];
  const fresh: Record<string, LiveResult> = {};

  ui.say();
  if (entries.length === 0) {
    ui.say(`${INDENT}${ui.dim(messages.matrix.live.none)}`);
    ui.say();
    return outcomes;
  }
  ensureDestination(runDir);
  ui.say(`${INDENT}${ui.dim(messages.matrix.live.header(entries.length, runDir))}`);

  const versions = versionSnapshot(canonRoot);
  const state = canonState(canonRoot, options.probe ?? runCheck);
  for (const entry of entries) {
    const id = liveId(entry);
    const missing = missingEnv(entry, options.env);
    if (missing.length > 0) {
      outcomes.push({ id, status: 'skipped', missing });
      ui.say(`${INDENT}${ui.dim(`- ${messages.matrix.live.skipped(id, missing)}`)}`);
      continue;
    }
    const started = Date.now();
    const matrixCase = cases.get(id);
    if (matrixCase === undefined) continue;
    const outcome = await runOne(canonRoot, runDir, entry, matrixCase, options, exec);
    fresh[id] = {
      case: entry.case,
      passed: outcome.passed,
      ...(outcome.failedStep === undefined ? {} : { failedStep: outcome.failedStep }),
      at: today(),
      canon: state,
      versions,
    };
    outcomes.push({
      id,
      status: outcome.passed ? 'passed' : 'failed',
      ...(outcome.failedStep === undefined ? {} : { failedStep: outcome.failedStep }),
      missing: [],
    });
    const line = messages.matrix.live.done(
      id,
      outcome.passed,
      outcome.failedStep,
      Math.round((Date.now() - started) / 1000),
    );
    ui.say(`${INDENT}${outcome.passed ? ui.ok(SYMBOL.check) : ui.bad(SYMBOL.cross)} ${line}`);
  }

  if (Object.keys(fresh).length > 0) {
    const merged = { ...loadLiveResults(canonRoot).results, ...fresh };
    const sorted = Object.fromEntries(Object.entries(merged).sort(([a], [b]) => a.localeCompare(b)));
    writeCatalogFiles(canonRoot, [
      { path: FILE.liveResults, content: formatJson({ schemaVersion: 1, results: sorted }) },
    ]);
  }
  const count = (status: LiveOutcome['status']): number =>
    outcomes.filter((outcome) => outcome.status === status).length;
  ui.say();
  ui.say(`${INDENT}${ui.bold(messages.matrix.live.summary(count('passed'), count('failed'), count('skipped')))}`);
  if (Object.keys(fresh).length > 0) ui.say(`${INDENT}${ui.dim(messages.matrix.live.written(FILE.liveResults))}`);
  ui.say();
  return outcomes;
}
