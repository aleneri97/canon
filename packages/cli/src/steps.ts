import { satisfies } from './catalog.ts';
import type { Stage } from './constants.ts';
import { AT_ROOT, KIND_ORDER, STAGE, STAGE_ORDER } from './constants.ts';
import { render } from './core.ts';
import type { CanonModule, Conditions } from './modules.ts';
import { byKindThenId } from './modules.ts';

type Values = Record<string, string | number>;

const applicable = <T extends Conditions>(entries: T[] | undefined, capabilities: Set<string>): T[] =>
  (entries ?? []).filter((entry) => satisfies(entry, capabilities));

const renderAll = (argv: string[], answers: Values): string[] => argv.map((arg) => render(arg, answers));

// What the scaffolder runs: the module's own command plus the arguments other modules add for their options.
export function scaffoldCommand(
  modules: CanonModule[],
  answers: Values,
  capabilities: Set<string>,
): string[] | undefined {
  const owner = modules.find((module) => module.scaffold !== undefined);
  if (owner?.scaffold === undefined) return undefined;

  const extra = [...modules]
    .sort(byKindThenId)
    .flatMap((module) => applicable(module.scaffoldArgs, capabilities).flatMap((entry) => entry.args));

  return renderAll([...owner.scaffold.run, ...extra], answers);
}

// Commands run by stage (setup, generate, derive, finish); inside a stage, by module kind and then id.
// `afterState` commands run later still, once `.canon.json` exists (see `afterStateCommands`): left out here.
export function postCommands(modules: CanonModule[], answers: Values, capabilities: Set<string>): string[][] {
  const steps = [...modules]
    .sort(byKindThenId)
    .flatMap((module) => applicable(module.commands, capabilities).filter((step) => step.afterState !== true));
  const stageOf = (step: { stage?: (typeof STAGE)[keyof typeof STAGE] }): number =>
    STAGE_ORDER.indexOf(step.stage ?? STAGE.setup);
  const ordered = [...steps].sort((a, b) => stageOf(a) - stageOf(b));

  return ordered.map((step) => renderAll(step.run, answers));
}

export type AfterStateCommand = { run: string[]; mayFail: boolean };

// Commands that only run once `.canon.json` is on disk, so their result (a first commit) captures it too.
export function afterStateCommands(
  modules: CanonModule[],
  answers: Values,
  capabilities: Set<string>,
): AfterStateCommand[] {
  const steps = [...modules]
    .sort(byKindThenId)
    .flatMap((module) => applicable(module.commands, capabilities).filter((step) => step.afterState === true));

  return steps.map((step) => ({ run: renderAll(step.run, answers), mayFail: step.mayFail === true }));
}

export function removals(modules: CanonModule[], answers: Values, capabilities: Set<string>): string[] {
  return [...modules]
    .sort(byKindThenId)
    .flatMap((module) => applicable(module.remove, capabilities).map((entry) => render(entry.path, answers)));
}

// One place a monorepo's commands and removals apply: the root (`at: "root"` entries) or one app (the rest).
export type Scope = {
  modules: CanonModule[];
  answers: Values;
  capabilities: Set<string>;
  // Where its commands run, and the prefix of the paths it removes.
  cwd: string;
  appDir: string;
  rootOnly: boolean;
};

export type ScopedCommand = { run: string[]; cwd: string; mayFail: boolean };

type Tagged = ScopedCommand & { stage: Stage; place: number; kind: CanonModule['kind']; id: string };

function tagged(scope: Scope, afterState: boolean): Tagged[] {
  return scope.modules.flatMap((module) =>
    applicable(module.commands, scope.capabilities)
      .filter((step) => (step.afterState === true) === afterState && (step.at === AT_ROOT) === scope.rootOnly)
      .map((step) => ({
        run: renderAll(step.run, scope.answers),
        cwd: scope.cwd,
        mayFail: step.mayFail === true,
        stage: step.stage ?? STAGE.setup,
        place: scope.rootOnly ? 0 : 1,
        kind: module.kind,
        id: module.id,
      })),
  );
}

// Stage first, then the root before the apps, then module kind and id: a `generate` in one app still runs before a
// `derive` at the root, whichever scope declared it.
const byOrder = (a: Tagged, b: Tagged): number =>
  STAGE_ORDER.indexOf(a.stage) - STAGE_ORDER.indexOf(b.stage) ||
  a.place - b.place ||
  KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) ||
  a.id.localeCompare(b.id);

export function commandsAcross(scopes: Scope[], afterState = false): ScopedCommand[] {
  return scopes
    .flatMap((scope) => tagged(scope, afterState))
    .sort(byOrder)
    .map(({ run, cwd, mayFail }) => ({ run, cwd, mayFail }));
}

// Paths relative to the project root, already prefixed with the app they belong to.
export function removalsAcross(scopes: Scope[]): string[] {
  return scopes.flatMap((scope) =>
    [...scope.modules].sort(byKindThenId).flatMap((module) =>
      applicable(module.remove, scope.capabilities)
        .filter((entry) => (entry.at === AT_ROOT) === scope.rootOnly)
        .map((entry) => {
          const path = render(entry.path, scope.answers);
          return scope.appDir === '' ? path : `${scope.appDir}/${path}`;
        }),
    ),
  );
}
