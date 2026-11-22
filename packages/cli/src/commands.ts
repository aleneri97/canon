import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { canonDocValues } from './canon-doc.ts';
import { capabilitiesFor, satisfies, universalCapabilities, withAutoModules } from './catalog.ts';
import {
  ANSWER,
  ASSEMBLE,
  AT_ROOT,
  BLOCK_MARKER,
  CANON_VERSION,
  CAPABILITY,
  CORE_MODULE,
  CUSTOM_RECIPE,
  DATE_LENGTH,
  DEFAULT_INDENT_SIZE,
  DEFAULT_INDENT_STYLE,
  DEFAULT_RIGOR,
  DIR,
  ENCODING,
  ERROR_CODE,
  INDENT,
  OWNER_SEPARATOR,
  PACKAGE_JSON,
  PROJECT_NAME,
  PROJECT_NAME_MAX,
  RIGOR,
  SCAFFOLD_ATTEMPTS,
  STALE_VERSIONS_DAYS,
  STATUS,
  SYMBOL,
  TOPOLOGY,
} from './constants.ts';
import type { Context, Contexts } from './contexts.ts';
import { APPS_FOLDER, buildContexts } from './contexts.ts';
import {
  CanonError,
  deepFill,
  deepMerge,
  formatJson,
  formatPackageJson,
  gitUserName,
  parseJsonc,
  render,
  safeJoin,
  today,
  ui,
} from './core.ts';
import type { Checker, Outcome, PlannedFile, ProjectState, Runner } from './engine.ts';
import {
  apply,
  buildState,
  ensureDestination,
  persist,
  projectReader,
  readState,
  removeFiles,
  resetScaffold,
  runCheck,
  runCommand,
} from './engine.ts';
import type { MachineReport } from './machine.ts';
import { checkMachineTools, printMachine } from './machine.ts';
import { messages } from './messages.ts';
import type { Assemble, CanonModule, ModuleFile } from './modules.ts';
import { byKind, byKindThenId, loadCatalogDefaults, loadModules, loadRecipes, resolveSelection } from './modules.ts';
import { installedBy } from './refresh.ts';
import { fillSlots } from './slots.ts';
import type { Scope } from './steps.ts';
import {
  afterStateCommands,
  commandsAcross,
  postCommands,
  removals,
  removalsAcross,
  scaffoldCommand,
} from './steps.ts';
import { compatError, daysSinceCheck, describe, loadVersions, resolveVersions, templateValues } from './versions.ts';

export { CANON_VERSION };

const LABEL_GAP = 3;
const UNTOUCHED_ACTIONS: Outcome['action'][] = ['unchanged', 'left-untouched', 'package-managed', 'ejected'];

// A recipe and the interactive menu both end up as a `Selection`; `createFromSelection` cannot tell them apart.
export type Selection = {
  recipe: string;
  topology: string;
  modules: string[];
  answers: Record<string, string | number>;
};

function readPart(module: CanonModule, folder: string, name: string): string {
  const path = safeJoin(join(module.dir, folder), name);

  if (!existsSync(path)) {
    throw new CanonError(ERROR_CODE.TEMPLATE_MISSING, messages.commands.templateMissing(module.id, name, path));
  }

  return readFileSync(path, ENCODING);
}

type Part = { module: string; name: string; body: string; keepExisting?: boolean };

const blockId = (name: string): string => name.replace(/^\d+-/, '').replace(/\.[a-z]+$/, '');

function readExistingJson(existing: string | undefined, path: string): unknown {
  if (existing === undefined) return {};

  try {
    return parseJsonc(existing);
  } catch (cause) {
    throw new CanonError(ERROR_CODE.FILE_INVALID_JSON, messages.commands.fileInvalidJson(path, String(cause)));
  }
}

function parseBlock(part: Part): unknown {
  try {
    return JSON.parse(part.body);
  } catch (cause) {
    throw new CanonError(
      ERROR_CODE.BLOCK_INVALID_JSON,
      messages.commands.blockInvalidJson(part.name, part.module, String(cause)),
    );
  }
}

// Only markdown gets block markers: they let `update` replace a block without touching what the owner wrote around it.
// `existing` is what a scaffolder already wrote at that path; markdown ignores it because canon owns those files.
function assembleParts(parts: Part[], how: Assemble, existing: string | undefined, path: string): string {
  if (how === ASSEMBLE.json) {
    const merged = parts.reduce<unknown>(
      (sum, part) => {
        const block = parseBlock(part);
        return part.keepExisting === true ? deepFill(sum, block) : deepMerge(sum, block);
      },
      readExistingJson(existing, path),
    );
    return basename(path) === PACKAGE_JSON ? formatPackageJson(merged) : formatJson(merged);
  }

  if (how === ASSEMBLE.lines) {
    const seen = new Set<string>();
    const isNew = (line: string): boolean => {
      if (line.trim() !== '' && seen.has(line)) return false;
      seen.add(line);
      return true;
    };
    const kept = existing?.replace(/\n+$/, '').split('\n') ?? [];
    const lines = [...kept, ...parts.flatMap((part) => part.body.split('\n'))];
    return `${lines.filter(isNew).join('\n')}\n`;
  }

  return `${parts
    .map((part) => `${BLOCK_MARKER.open(blockId(part.name))}\n${part.body}\n${BLOCK_MARKER.close(blockId(part.name))}`)
    .join('\n\n')}\n`;
}

// One module owns the skeleton (`template`); the rest fill its slots. Order inside a slot is kind, then id: never the recipe's.
function buildSlotted(
  path: string,
  claimants: { module: CanonModule; file: ModuleFile }[],
  capabilities: Set<string>,
  values: Record<string, string | number>,
): PlannedFile | undefined {
  const owner = claimants.find(({ file }) => file.template !== undefined);
  const fillers = claimants
    .filter(({ file }) => file.assemble === ASSEMBLE.slots)
    .sort((a, b) => byKindThenId(a.module, b.module));
  const fills = fillers.flatMap(({ module, file }) =>
    (file.blocks ?? [])
      .filter((block) => satisfies(block, capabilities))
      .map((block) => ({
        module: module.id,
        block: block.name,
        body: render(readPart(module, DIR.blocks, block.name), values),
      })),
  );

  if (owner === undefined) {
    if (fills.length === 0) return undefined;
    throw new CanonError(
      ERROR_CODE.SLOT_NO_TEMPLATE,
      messages.slots.noTemplate(path, [...new Set(fills.map((fill) => fill.module))]),
    );
  }

  const skeleton = render(readPart(owner.module, DIR.files, owner.file.template as string), values);

  return {
    path,
    mode: owner.file.mode,
    module: [owner.module.id, ...new Set(fills.map((fill) => fill.module))].join(OWNER_SEPARATOR),
    content: fillSlots(skeleton, fills, path),
  };
}

// With blocks, several modules can contribute to one path; if no block qualifies the file is not generated.
// `readExisting` gives what a scaffolder already wrote at a path: JSON and lines files are built on top of it.
export function buildPlan(
  modules: CanonModule[],
  answers: Record<string, string | number>,
  capabilities: Set<string>,
  readExisting: (path: string) => string | undefined = () => undefined,
  machine: MachineReport = {},
  // In a monorepo the root and each app are planned apart: the root takes only the files marked `at: "root"`, an app the
  // rest. Left out (a single app, where the root and the app are one folder) it takes every file.
  rootOnly?: boolean,
): PlannedFile[] {
  const plan: PlannedFile[] = [];
  // Computed once from the selection, so a block can use them like any other value.
  const values = {
    ...answers,
    canonVersion: CANON_VERSION,
    ...canonDocValues(modules, machine, capabilities, answers),
  };
  const copies: { module: CanonModule; file: ModuleFile }[] = [];
  const grouped = new Map<string, { module: CanonModule; file: ModuleFile }[]>();

  for (const module of [...modules].sort(byKind)) {
    for (const file of module.files) {
      if (!satisfies(file, capabilities)) continue;
      if (rootOnly !== undefined && (file.at === AT_ROOT) !== rootOnly) continue;
      if (file.sameAs !== undefined) copies.push({ module, file });
      else grouped.set(file.path, [...(grouped.get(file.path) ?? []), { module, file }]);
    }
  }

  for (const [path, claimants] of grouped) {
    const [first] = claimants;
    if (first === undefined) continue;

    if (claimants.some(({ file }) => file.assemble === ASSEMBLE.slots)) {
      const built = buildSlotted(path, claimants, capabilities, values);
      if (built !== undefined) plan.push(built);
      continue;
    }

    if (first.file.blocks === undefined) {
      // A skeleton nobody fills still has its slots: they leave no trace, as when something fills them.
      plan.push({
        path,
        mode: first.file.mode,
        module: first.module.id,
        content: fillSlots(render(readPart(first.module, DIR.files, first.file.template as string), values), [], path),
      });
      continue;
    }

    const parts = claimants.flatMap(({ module, file }) =>
      (file.blocks ?? [])
        .filter((block) => satisfies(block, capabilities))
        .map((block) => ({
          module: module.id,
          name: block.name,
          body: render(readPart(module, DIR.blocks, block.name), values).trimEnd(),
          ...(block.keepExisting === undefined ? {} : { keepExisting: block.keepExisting }),
        })),
    );
    if (parts.length === 0) continue;

    const assemble = first.file.assemble ?? ASSEMBLE.markdown;
    plan.push({
      path,
      mode: first.file.mode,
      module: [...new Set(parts.map((part) => part.module))].join(OWNER_SEPARATOR),
      content: assembleParts(parts, assemble, readExisting(path), path),
      assemble,
    });
  }

  // Copies go last: they need the original file already assembled.
  for (const { module, file } of copies) {
    const original = plan.find((entry) => entry.path === file.sameAs);
    if (original !== undefined) {
      plan.push({ path: file.path, mode: file.mode, module: module.id, content: original.content });
    }
  }

  return plan;
}

const ACTION_STYLE: Record<Outcome['action'], (text: string) => string> = {
  created: ui.ok,
  regenerated: ui.ok,
  normalized: ui.ok,
  merged: ui.ok,
  unchanged: ui.dim,
  'left-untouched': ui.dim,
  'package-managed': ui.dim,
  ejected: ui.dim,
  'backed-up-and-overwritten': ui.warn,
  conflict: ui.bad,
};

function report(outcomes: Outcome[], dryRun: boolean): void {
  const width = Math.max(...outcomes.map((outcome) => outcome.path.length));

  ui.say();
  for (const outcome of outcomes) {
    const paint = ACTION_STYLE[outcome.action];
    const detail = outcome.detail === undefined ? '' : ui.dim(`${INDENT}${outcome.detail}`);
    ui.say(`${INDENT}${outcome.path.padEnd(width)}${INDENT}${paint(outcome.action)}${detail}`);
  }

  const touched = outcomes.filter((outcome) => !UNTOUCHED_ACTIONS.includes(outcome.action)).length;

  ui.say();
  ui.say(ui.dim(`${INDENT}${messages.commands.filesChanged(touched, outcomes.length, dryRun)}`));
  if (dryRun) ui.say(ui.dim(`${INDENT}${messages.commands.dryRunNotice}`));
  ui.say();
}

export function baseAnswers(
  canonRoot: string,
  name: string,
  overrides: Record<string, string | number> = {},
): Record<string, string | number> {
  const manifest = loadVersions(canonRoot);

  return {
    [ANSWER.projectName]: name,
    [ANSWER.locale]: loadCatalogDefaults(canonRoot).locale,
    // Rigor travels as an answer so `.canon.json` keeps it: `update` needs it to evaluate rigor-gated blocks.
    [ANSWER.rigor]: DEFAULT_RIGOR,
    [ANSWER.indentStyle]: DEFAULT_INDENT_STYLE,
    [ANSWER.indentSize]: DEFAULT_INDENT_SIZE,
    [ANSWER.year]: new Date().getFullYear(),
    [ANSWER.today]: today(),
    [ANSWER.licenseHolder]: gitUserName() ?? name,
    ...templateValues(manifest),
    ...overrides,
  };
}

export function selectionFromRecipe(canonRoot: string, name: string, recipeId: string): Selection {
  const recipes = loadRecipes(canonRoot);
  const recipe = recipes.get(recipeId);

  if (recipe === undefined) {
    throw new CanonError(ERROR_CODE.RECIPE_UNKNOWN, messages.commands.recipeUnknown(recipeId, [...recipes.keys()]));
  }

  if (recipe.status === STATUS.rejected) {
    throw new CanonError(
      ERROR_CODE.RECIPE_RETIRED,
      messages.commands.recipeRetired(recipe.id, recipe.retired?.reason ?? ''),
    );
  }

  return {
    recipe: recipe.id,
    topology: recipe.topology,
    modules: recipe.modules,
    answers: baseAnswers(canonRoot, name, recipe.rigor === undefined ? {} : { [ANSWER.rigor]: recipe.rigor }),
  };
}

// The CLI twin of the board: the same shape it builds, from ids given on the command line.
export function selectionFromModules(
  canonRoot: string,
  name: string,
  ids: string[],
  rigor?: string,
  topology: string = TOPOLOGY.singleApp,
): Selection {
  const allowed = Object.values(RIGOR);
  if (rigor !== undefined && !allowed.some((value) => value === rigor)) {
    throw new CanonError(ERROR_CODE.ARG_INVALID, messages.errors.rigorInvalid(rigor, allowed));
  }
  const topologies = [TOPOLOGY.singleApp, TOPOLOGY.monorepo];
  if (!topologies.some((value) => value === topology)) {
    throw new CanonError(ERROR_CODE.ARG_INVALID, messages.errors.topologyInvalid(topology, topologies));
  }
  const named = ids.map((id) => id.trim()).filter((id) => id !== '');
  if (named.length === 0) throw new CanonError(ERROR_CODE.ARG_MISSING, messages.errors.modulesEmpty);
  const picks = named.filter((id) => id !== CORE_MODULE);

  return {
    recipe: CUSTOM_RECIPE,
    topology,
    modules: [CORE_MODULE, ...new Set(picks)],
    answers: baseAnswers(canonRoot, name, rigor === undefined ? {} : { [ANSWER.rigor]: rigor }),
  };
}

// The engine's view of a create: what to run and write, whatever the topology. A single app is the degenerate case,
// with the root and the app being one folder, so it goes through exactly the functions it always did.
type Build = {
  // `folder` is where the scaffold writes, relative to the project: empty for a single app, `apps/<app>` in a monorepo.
  scaffolds: { cwd: string; argv: string[]; folder: string }[];
  removePaths: string[];
  commands: { cwd: string; argv: string[] }[];
  afterState: { cwd: string; argv: string[]; mayFail: boolean }[];
  plan: (machine: MachineReport) => PlannedFile[];
};

function buildFor(
  contexts: Contexts,
  answers: Record<string, string | number>,
  destination: string,
  hooks: { capabilities: Set<string> },
): Build {
  const withApp = (context: Context): Record<string, string | number> => ({
    ...answers,
    appName: context.appName,
    appDir: context.appDir,
  });
  const { root, apps } = contexts;

  if (apps.length === 0) {
    const values = withApp(root);
    return {
      scaffolds: (() => {
        const argv = scaffoldCommand(root.modules, values, hooks.capabilities);
        return argv === undefined ? [] : [{ cwd: process.cwd(), argv, folder: '' }];
      })(),
      removePaths: removals(root.modules, values, hooks.capabilities),
      commands: postCommands(root.modules, values, hooks.capabilities).map((argv) => ({ cwd: destination, argv })),
      afterState: afterStateCommands(root.modules, values, hooks.capabilities).map((entry) => ({
        cwd: destination,
        argv: entry.run,
        mayFail: entry.mayFail,
      })),
      plan: (machine) => buildPlan(root.modules, values, hooks.capabilities, projectReader(destination), machine),
    };
  }

  const scopes: Scope[] = [
    { ...scopeOf(root, withApp(root), destination), rootOnly: true },
    ...apps.map((app) => ({ ...scopeOf(app, withApp(app), destination), rootOnly: false })),
  ];
  const read = projectReader(destination);

  return {
    scaffolds: apps.flatMap((app) => {
      const argv = scaffoldCommand(app.modules, withApp(app), app.capabilities);
      return argv === undefined ? [] : [{ cwd: join(destination, APPS_FOLDER), argv, folder: app.appDir }];
    }),
    removePaths: removalsAcross(scopes),
    commands: commandsAcross(scopes).map(({ run, cwd }) => ({ cwd, argv: run })),
    afterState: commandsAcross(scopes, true).map(({ run, cwd, mayFail }) => ({ cwd, argv: run, mayFail })),
    // A path can be written by the root pass and by an app's (a root entry that adds a dependency to an app's
    // package.json): the later pass starts from what the earlier one planned, so the file keeps both.
    plan: (machine) => {
      const planned = new Map<string, PlannedFile>();
      const readPlanned = (prefix: string) => (path: string) => {
        const full = prefix === '' ? path : `${prefix}/${path}`;
        return planned.get(full)?.content ?? read(full);
      };
      for (const file of buildPlan(root.modules, withApp(root), root.capabilities, readPlanned(''), machine, true)) {
        planned.set(file.path, file);
      }
      for (const app of apps) {
        const files = buildPlan(app.modules, withApp(app), app.capabilities, readPlanned(app.appDir), machine, false);
        for (const file of files)
          planned.set(`${app.appDir}/${file.path}`, { ...file, path: `${app.appDir}/${file.path}` });
      }
      return [...planned.values()];
    },
  };
}

const scopeOf = (
  context: Context,
  values: Record<string, string | number>,
  destination: string,
): Omit<Scope, 'rootOnly'> => ({
  modules: context.modules,
  answers: values,
  capabilities: context.capabilities,
  cwd: context.appDir === '' ? destination : join(destination, context.appDir),
  appDir: context.appDir,
});

// The one check every way of creating goes through; `canon create` also runs it before the board opens, so a bad
// name is not found after everything was chosen.
export function assertProjectName(name: string): void {
  if (name.length > PROJECT_NAME_MAX || !PROJECT_NAME.test(name)) {
    throw new CanonError(ERROR_CODE.ARG_INVALID, messages.errors.projectNameInvalid(name, PROJECT_NAME_MAX));
  }
}

export function createFromSelection(
  canonRoot: string,
  name: string,
  selection: Selection,
  options: { dryRun: boolean; run?: Runner; check?: Checker; machine?: MachineReport },
): void {
  assertProjectName(name);
  const destination = join(process.cwd(), name);

  if (existsSync(destination) && readdirSync(destination).length > 0) {
    throw new CanonError(ERROR_CODE.DESTINATION_NOT_EMPTY, messages.commands.destinationNotEmpty(name));
  }

  const rigor = selection.answers[ANSWER.rigor];
  const monorepo = selection.topology === TOPOLOGY.monorepo;
  const catalog = loadModules(canonRoot);
  // Auto modules are added here, not in the menu, so a recipe and the board yield the same project; `.canon.json` stores the expanded list.
  const moduleIds = withAutoModules(selection.modules, catalog, rigor, selection.topology);
  // What every context has whatever its app: the rigor, and in a monorepo the topology itself.
  const universal = universalCapabilities(rigor, selection.topology);
  const modules = resolveSelection(moduleIds, catalog, universal, selection.topology);
  const capabilities = capabilitiesFor(modules, rigor);
  if (monorepo) capabilities.add(CAPABILITY.monorepo);
  const manifest = loadVersions(canonRoot);
  // Before anything is written: a combination whose packages cannot share a version fails here, by name.
  const compat = resolveVersions(moduleIds, manifest);
  const [problem] = compat.problems;
  if (problem !== undefined) throw compatError(problem);
  const answers = { ...selection.answers, ...compat.overrides };
  const contexts = buildContexts(modules, selection.topology, name, capabilities, universal);
  const build = buildFor(contexts, answers, destination, { capabilities });
  const run = options.run ?? runCommand;
  const step = (cwd: string, argv: string[], mayFail = false, unattended = false): void => {
    ui.say(`${INDENT}${ui.dim(`${SYMBOL.prompt} ${argv.join(' ')}`)}`);
    if (options.dryRun) return;
    try {
      run(cwd, argv, { unattended });
    } catch (error) {
      if (!mayFail) throw error;
      ui.say(`${INDENT}${ui.warn(SYMBOL.warning)} ${messages.commands.commandMayFail(argv.join(' '), String(error))}`);
    }
  };

  if (!options.dryRun) ensureDestination(destination);

  ui.say();
  ui.say(
    `${INDENT}${ui.bold(name)}${INDENT}${ui.dim(messages.commands.createHeader(selection.recipe, selection.topology))}`,
  );
  ui.say();
  const installed = new Set(
    modules.flatMap((module) => installedBy(module, manifest, capabilities).map((item) => item.name)),
  );
  for (const line of describe(manifest, installed)) ui.say(`${INDENT}${ui.dim(line)}`);
  const age = daysSinceCheck(manifest, today());
  if (age !== undefined && age > STALE_VERSIONS_DAYS) {
    ui.say(`${INDENT}${ui.warn(SYMBOL.warning)} ${messages.versions.stale(age)}`);
  }
  ui.say();

  // Before anything is written: a missing tool is better known now than after a 30-second scaffold.
  const machine = options.machine ?? checkMachineTools(modules, answers, options.check ?? runCheck);
  printMachine(modules, machine, answers);

  // A scaffolder can fail and still exit 0 (create-hono, when its own prompt closes with no one to answer it). Every
  // scaffold leaves a package.json in its folder, so one that leaves none, or exits with an error, runs once more.
  const scaffold = ({ cwd, argv, folder }: Build['scaffolds'][number]): void => {
    const written = join(folder, PACKAGE_JSON);
    for (let attempt = 1; ; attempt += 1) {
      let failure: unknown;
      try {
        step(cwd, argv, false, true);
      } catch (error) {
        failure = error;
      }
      if (options.dryRun || (failure === undefined && existsSync(join(destination, written)))) return;
      const command = argv.join(' ');
      if (attempt === SCAFFOLD_ATTEMPTS) {
        throw (
          failure ??
          new CanonError(ERROR_CODE.SCAFFOLD_EMPTY, messages.commands.scaffoldEmpty(command, written, attempt))
        );
      }
      const reason = failure === undefined ? undefined : String(failure);
      ui.say(`${INDENT}${ui.warn(SYMBOL.warning)} ${messages.commands.scaffoldRetry(command, reason)}`);
      resetScaffold(destination, folder);
    }
  };

  // The scaffolders run first; everything after builds on the files they wrote. In a monorepo each app has its own.
  if (monorepo && !options.dryRun) mkdirSync(join(destination, APPS_FOLDER), { recursive: true });
  for (const entry of build.scaffolds) scaffold(entry);
  if (!options.dryRun) removeFiles(destination, build.removePaths);

  const plan = build.plan(machine);
  const outcomes = apply({ destination, plan, previous: undefined, dryRun: options.dryRun, adopt: true });
  report(outcomes, options.dryRun);

  for (const command of build.commands) step(command.cwd, command.argv);
  if (build.commands.length > 0) ui.say();

  if (!options.dryRun) {
    persist(
      destination,
      buildState({
        previous: undefined,
        canonVersion: CANON_VERSION,
        recipe: selection.recipe,
        topology: selection.topology,
        answers: answers,
        modules: moduleIds,
        plan,
        destination,
        machine,
      }),
    );
    ui.say(`${INDENT}${ui.ok(SYMBOL.check)} ${messages.commands.stateWritten}`);
    ui.say();
  }

  // Runs after `.canon.json` exists, so the first commit a module declares (core-quality's) captures it too.
  for (const entry of build.afterState) step(entry.cwd, entry.argv, entry.mayFail);
  if (build.afterState.length > 0 && !options.dryRun) ui.say();
}

export function update(canonRoot: string, options: { dryRun: boolean }): void {
  const destination = process.cwd();
  const previous = readState(destination);

  if (previous === undefined) {
    throw new CanonError(ERROR_CODE.NOT_A_CANON_PROJECT, messages.errors.notACanonProjectUpdate);
  }
  if (previous.topology === TOPOLOGY.monorepo) {
    throw new CanonError(ERROR_CODE.ARG_INVALID, messages.errors.updateMonorepo);
  }

  const rigor = previous.answers[ANSWER.rigor];
  const catalog = loadModules(canonRoot);
  const modules = resolveSelection(previous.modules, catalog, capabilitiesFor([], rigor));
  // The files on disk are the base: what a scaffolder wrote is not in the blocks and must not be lost.
  const plan = buildPlan(
    modules,
    previous.answers,
    capabilitiesFor(modules, rigor),
    projectReader(destination),
    previous.machine,
  );

  ui.say();
  ui.say(
    `${INDENT}${ui.bold(messages.commands.updateTitle)}${INDENT}${ui.dim(messages.commands.updateHeader(previous.canonVersion, CANON_VERSION))}`,
  );

  const outcomes = apply({ destination, plan, previous, dryRun: options.dryRun });
  report(outcomes, options.dryRun);

  if (!options.dryRun) {
    persist(
      destination,
      buildState({
        previous,
        canonVersion: CANON_VERSION,
        recipe: previous.recipe,
        topology: previous.topology,
        answers: previous.answers,
        modules: previous.modules,
        plan,
        destination,
      }),
    );
  }
}

export function why(canonRoot: string, path: string, options: { history?: boolean } = {}): void {
  const state = readState(process.cwd());

  if (state === undefined) {
    throw new CanonError(ERROR_CODE.NOT_A_CANON_PROJECT, messages.errors.notACanonProject);
  }

  const record = state.files[path];

  if (record === undefined) {
    ui.say();
    ui.say(`${INDENT}${messages.why.notPlacedByCanon(path)}`);
    ui.say();
    return;
  }

  const catalog = loadModules(canonRoot);
  const ids = record.module.split(OWNER_SEPARATOR);
  const owners = ids.map((id) => ({ id, module: catalog.get(id) }));
  const several = owners.length > 1;
  const named = (id: string, text: string): string => (several ? `${id}: ${text}` : text);
  const { labels } = messages.why;
  const labelWidth = Math.max(...Object.values(labels).map((label) => label.length)) + LABEL_GAP;
  const label = (text: string): string => ui.accent(text.padEnd(labelWidth));
  const lines = (title: string, texts: string[]): void => {
    for (const [index, text] of texts.entries()) {
      ui.say(`${INDENT}${index === 0 ? label(title) : ' '.repeat(labelWidth)}${text}`);
    }
  };

  ui.say();
  ui.say(`${INDENT}${ui.bold(path)}`);
  ui.say();
  ui.say(`${INDENT}${label(labels.module)}${record.module}`);
  ui.say(
    `${INDENT}${label(labels.mode)}${record.mode}${INDENT}${ui.dim(`— ${messages.why.modes[record.mode] ?? ''}`)}`,
  );
  lines(
    labels.reason,
    owners.map(({ id, module }) => named(id, module?.reason ?? ui.dim(messages.why.moduleGone))),
  );

  const known = owners.flatMap(({ id, module }) => (module === undefined ? [] : [{ id, module }]));
  if (known.length > 0) {
    lines(
      labels.status,
      known.map(({ id, module }) => {
        const last = module.history[module.history.length - 1];
        const sameKind = last === undefined ? 0 : module.history.filter((entry) => entry.to === last.to).length;
        return named(
          id,
          last === undefined ? module.status : messages.why.statusLine(module.status, sameKind, last.at, last.reason),
        );
      }),
    );

    if (options.history === true) {
      for (const { id, module } of known) {
        ui.say();
        ui.say(`${INDENT}${ui.accent(several ? `${messages.why.historyTitle} ${id}` : messages.why.historyTitle)}`);
        for (const entry of module.history) {
          ui.say(`${INDENT}${INDENT}${messages.why.historyEntry(entry.to, entry.at, entry.by, entry.reason)}`);
        }
      }
    } else if (known.some(({ module }) => module.history.length > 1)) {
      ui.say(`${INDENT}${INDENT}${ui.dim(messages.why.historyHint(path))}`);
    }
  }

  ui.say();
  ui.say(`${INDENT}${ui.accent(messages.why.toChange)}`);
  for (const { id } of owners) {
    ui.say(`${INDENT}${INDENT}${messages.why.editIn(id)}${INDENT}${ui.dim(messages.why.inCanonRepo)}`);
  }
  ui.say(`${INDENT}${ui.accent(messages.why.toStopReceiving)}`);
  for (const { id } of owners) {
    ui.say(`${INDENT}${INDENT}${messages.why.eject(id)}${INDENT}${ui.dim(messages.why.notImplemented)}`);
  }
  ui.say();
}

export function status(): void {
  const state: ProjectState | undefined = readState(process.cwd());

  if (state === undefined) {
    ui.say();
    ui.say(`${INDENT}${messages.status.notCanonFolder}`);
    ui.say();
    return;
  }

  const { labels } = messages.status;
  const labelWidth = Math.max(...Object.values(labels).map((label) => label.length)) + LABEL_GAP;
  const label = (text: string): string => ui.accent(text.padEnd(labelWidth));

  ui.say();
  ui.say(
    `${INDENT}${ui.bold(messages.status.recipe(state.recipe))}${INDENT}${ui.dim(messages.status.versionLine(state.topology, state.canonVersion))}`,
  );
  ui.say(
    `${INDENT}${ui.dim(messages.status.datesLine(state.createdAt.slice(0, DATE_LENGTH), state.updatedAt.slice(0, DATE_LENGTH)))}`,
  );
  ui.say();
  ui.say(`${INDENT}${label(labels.modules)}${state.modules.join(', ')}`);
  ui.say(`${INDENT}${label(labels.files)}${messages.status.filesUnderControl(Object.keys(state.files).length)}`);
  ui.say();
}
