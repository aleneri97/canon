import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  APP,
  type App,
  AREA,
  type Area,
  ASSEMBLE,
  type Assemble,
  AT_ROOT,
  CAPABILITY,
  DIR,
  ENCODING,
  ERROR_CODE,
  type ErrorCode,
  FALLBACK_LOCALE,
  FILE,
  type FileMode,
  JSON_EXTENSION,
  KIND_ORDER,
  LIVE_ENV_NAME,
  LOCALE,
  type MACHINE_SCOPE,
  MACHINE_SCOPES,
  MODE,
  MODULE_KIND,
  RIGOR,
  type Rigor,
  STAGE_ORDER,
  STATUS,
  type Stage,
  TOPOLOGY,
} from './constants.ts';
import { CanonError } from './core.ts';
import { messages } from './messages.ts';

export type { Assemble, FileMode };

const ASSEMBLES = Object.values(ASSEMBLE);
const APPS = Object.values(APP);
const MODES = Object.values(MODE);
const AREAS = Object.values(AREA);
const STATUSES = Object.values(STATUS);
const SOURCE_FIELDS = ['repo', 'path', 'ref', 'license'] as const;
const CONDITION_FIELDS = ['requires', 'requiresAny', 'unless'] as const;
const TRANSITION_CONTEXT_FIELDS = ['version', 'stack', 'project', 'evidence'] as const;

export type Conditions = {
  requires?: string[];
  requiresAny?: string[];
  unless?: string[];
};

export type BlockRef = Conditions & {
  name: string;
  // The value already in the file (what a scaffolder wrote) wins over this block's.
  keepExisting?: boolean;
};

export type ModuleFile = Conditions & {
  path: string;
  template?: string;
  blocks?: BlockRef[];
  assemble?: Assemble;
  sameAs?: string;
  source?: ModuleSource;
  mode: FileMode;
  // "root": in a monorepo the file goes to the project root instead of into the module's app. Ignored otherwise.
  at?: typeof AT_ROOT;
};

// A command is an argument list, never a shell string, so nothing in it is ever interpreted by a shell.
export type Step = Conditions & {
  run: string[];
  // When it runs (`setup` when absent); the order of the recipe never decides it. See docs/catalog-flow.md, "Command stages".
  stage?: Stage;
  // Runs after `.canon.json` is written, so a first commit captures the finished tree, state file included.
  afterState?: boolean;
  // A failure only warns instead of stopping `create` (no git identity configured, gitleaks missing).
  mayFail?: boolean;
  // "root": runs once at the project root instead of once per app. Ignored outside a monorepo.
  at?: typeof AT_ROOT;
};

export type ScaffoldArgs = Conditions & { args: string[] };

export type Removal = Conditions & { path: string; at?: typeof AT_ROOT };

export type Scaffold = { run: string[] };

// A binary that lives on the machine, not in the project. `check` and `setup` are argument lists,
// never shell strings; `install` has one per `process.platform`. `expects` is a template for the
// version the project needs (pnpm: the one `packageManager` pins).
export type Machine = {
  bin: string;
  check: string[];
  scope: (typeof MACHINE_SCOPE)[keyof typeof MACHINE_SCOPE];
  expects?: string;
  install?: Record<string, string[]>;
  upgrade?: Record<string, string[]>;
  setup?: string[];
};

export type LiveProof = { name: string; case: string; env: string[]; run: string[] };

export type CanonModule = {
  id: string;
  kind: 'core' | 'foundation' | 'addon' | 'machine';
  status: keyof typeof STATUS;
  reason: string;
  provides: string[];
  requires: string[];
  conflicts: string[];
  files: ModuleFile[];
  dir: string;
  category?: string;
  label?: string;
  requiresAny?: string[];
  variants?: Record<string, string>;
  bestFor?: string;
  // Position among the options of its category; the ones without it follow by id.
  order?: number;
  recommended?: true | string[];
  packages?: string[];
  // Enters on its own once its `requires` is met; it is not a menu option.
  auto?: boolean;
  // A resource the module's tooling takes on the host (fixed ports): matrix cases that share one run one at a time.
  exclusive?: string;
  // Packages it installs that have no versions.json entry of their own, each at a version given as a template
  // (`{{angularCliVersion}}`): `canon refresh` reads their peer dependencies too, next to those of `packages`.
  alsoInstalls?: Record<string, string>;
  // Set when the module installs through another one's own tool (`ng add`) and so has no
  // versions.json entry of its own: `by` is the capability of the module whose version stands in.
  resolvedVersion?: { by: string };
  // The official CLI that generates the project's base; canon then works on top of what it wrote.
  scaffold?: Scaffold;
  scaffoldArgs?: ScaffoldArgs[];
  // `foundation` only: in a monorepo this module owns `apps/<app>`. Ignored outside a monorepo.
  app?: App;
  // Set only on `kind: "machine"`, which is what `canon create` checks before scaffolding.
  machine?: Machine;
  // Run once the files are written, in module-kind order.
  commands?: Step[];
  // Commands that prove the module works beyond `verify` (a Storybook that builds); the matrix runs them.
  proof?: string[][];
  // Proofs against a real account (Supabase, Resend): `canon matrix --live` runs one in the matrix case it names, only when
  // every variable in `env` is set, and the default matrix never does.
  live?: LiveProof[];
  // Files the scaffolder writes that canon does not want.
  remove?: Removal[];
  reviewedAt: string;
  reviewEvery: string;
  watch: string[];
  source?: ModuleSource;
  // Every status change, oldest first, never overwritten: `canon why` shows the last one plus a count.
  history: Transition[];
  // When a rejected module is worth another look: a version range or a sentence, read by people for now.
  reconsiderWhen?: string;
};

export type ModuleSource = {
  repo: string;
  path: string;
  ref: string;
  license: string;
};

export type Transition = {
  to: keyof typeof STATUS;
  at: string;
  by: string;
  // Required when `to` is `rejected`; optional otherwise (a module's own `reason` already says why it exists).
  reason?: string;
  // `evidence` names the matrix case and commit that backed an approval.
  context?: { version?: string; stack?: string; project?: string; evidence?: string };
};

// Categories keep the simpler retire-and-done fact modules used to have: a category is a menu
// grouping, not something with a trial/approved lifecycle of its own.
export type Retired = {
  at: string;
  reason: string;
  replacedBy?: string;
};

export type Recipe = {
  id: string;
  name: string;
  description: string;
  status: keyof typeof STATUS;
  topology: (typeof TOPOLOGY)[keyof typeof TOPOLOGY];
  modules: string[];
  asks: string[];
  rigor?: Rigor;
  // A retired recipe is `rejected` and says why; create refuses it and the menu does not list it.
  retired?: Retired;
};

export type Category = {
  id: string;
  title: string;
  area: Area;
  order: number;
  // A pivot category cannot be left empty (the framework).
  pivot?: boolean;
  preselected: boolean;
  requires?: string[];
  requiresAny?: string[];
  retired?: Retired;
};

const stringList = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((entry) => typeof entry === 'string');

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const invalid = (code: ErrorCode, message: string): CanonError => new CanonError(code, message);

function validateRetired(raw: unknown, where: string, code: ErrorCode): Retired | undefined {
  if (raw === undefined) return undefined;
  if (!isRecord(raw)) throw invalid(code, messages.modules.retiredShape(where));

  for (const field of ['at', 'reason'] as const) {
    if (typeof raw[field] !== 'string' || raw[field] === '') {
      throw invalid(code, messages.modules.mustBeText(`${where}: "retired.${field}"`));
    }
  }
  if (raw.replacedBy !== undefined && typeof raw.replacedBy !== 'string') {
    throw invalid(code, messages.modules.retiredReplacedBy(where));
  }

  return {
    at: raw.at as string,
    reason: raw.reason as string,
    ...(raw.replacedBy === undefined ? {} : { replacedBy: raw.replacedBy as string }),
  };
}

function validateTransitionContext(raw: unknown, where: string): Transition['context'] {
  if (raw === undefined) return undefined;
  if (!isRecord(raw)) throw invalid(ERROR_CODE.MODULE_INVALID, messages.modules.transitionContextShape(where));

  const context: NonNullable<Transition['context']> = {};
  for (const field of TRANSITION_CONTEXT_FIELDS) {
    const found = raw[field];
    if (found === undefined) continue;
    if (typeof found !== 'string')
      throw invalid(ERROR_CODE.MODULE_INVALID, messages.modules.mustBeText(`${where}.${field}`));
    context[field] = found;
  }
  return context;
}

// One entry of a module's `history`. `reason` is required only when `to` is `rejected`: it is
// the fact `canon why` and the reopen-warning read, so a rejection can never be silent.
function validateTransition(raw: Record<string, unknown>, where: string): Transition {
  const to = raw.to;
  if (typeof to !== 'string' || !STATUSES.includes(to as (typeof STATUSES)[number])) {
    throw invalid(ERROR_CODE.MODULE_INVALID, messages.modules.mustBeOneOf(`${where}.to`, STATUSES));
  }
  for (const field of ['at', 'by'] as const) {
    if (typeof raw[field] !== 'string' || raw[field] === '') {
      throw invalid(ERROR_CODE.MODULE_INVALID, messages.modules.mustBeText(`${where}.${field}`));
    }
  }
  if (raw.reason !== undefined && typeof raw.reason !== 'string') {
    throw invalid(ERROR_CODE.MODULE_INVALID, messages.modules.mustBeText(`${where}.reason`));
  }
  if (to === STATUS.rejected && (raw.reason === undefined || raw.reason === '')) {
    throw invalid(ERROR_CODE.MODULE_INVALID, messages.modules.transitionNeedsReason(where));
  }

  const context = validateTransitionContext(raw.context, `${where}.context`);
  return {
    to: to as Transition['to'],
    at: raw.at as string,
    by: raw.by as string,
    ...(raw.reason === undefined ? {} : { reason: raw.reason as string }),
    ...(context === undefined ? {} : { context }),
  };
}

function validateConditions(raw: Record<string, unknown>, where: string): Conditions {
  const conditions: Conditions = {};

  for (const field of CONDITION_FIELDS) {
    const value = raw[field];
    if (value === undefined) continue;
    if (!stringList(value)) {
      throw invalid(ERROR_CODE.MODULE_INVALID, messages.modules.mustBeTextList(`${where}.${field}`));
    }
    conditions[field] = value;
  }

  return conditions;
}

function validateBlock(raw: unknown, where: string): BlockRef {
  if (typeof raw === 'string') return { name: raw };

  if (!isRecord(raw) || typeof raw.name !== 'string') {
    throw invalid(ERROR_CODE.MODULE_INVALID, messages.modules.blockShape(where));
  }
  if (raw.keepExisting !== undefined && typeof raw.keepExisting !== 'boolean') {
    throw invalid(ERROR_CODE.MODULE_INVALID, messages.modules.mustBeBoolean(`${where}.keepExisting`));
  }

  return {
    name: raw.name,
    ...validateConditions(raw, where),
    ...(raw.keepExisting === undefined ? {} : { keepExisting: raw.keepExisting }),
  };
}

function validateSource(raw: unknown, where: string): ModuleSource | undefined {
  if (raw === undefined) return undefined;
  if (!isRecord(raw) || SOURCE_FIELDS.some((field) => typeof raw[field] !== 'string' || raw[field] === '')) {
    throw invalid(ERROR_CODE.MODULE_INVALID, messages.modules.sourceFields(where, SOURCE_FIELDS));
  }
  return {
    repo: raw.repo as string,
    path: raw.path as string,
    ref: raw.ref as string,
    license: raw.license as string,
  };
}

// Shared by files, commands and removals: "root" sends the entry to the project root in a monorepo.
function validateAt(value: unknown, where: string): typeof AT_ROOT | undefined {
  if (value === undefined) return undefined;
  if (value !== AT_ROOT)
    throw invalid(ERROR_CODE.MODULE_INVALID, messages.modules.mustBeOneOf(`${where}.at`, [AT_ROOT]));
  return value;
}

function validateFile(raw: unknown, index: number, manifest: string): ModuleFile {
  const where = `${manifest}: files[${index}]`;
  const file = isRecord(raw) ? raw : {};
  const { path, template, blocks, assemble, sameAs, mode } = file;
  const source = validateSource(file.source, where);
  const at = validateAt(file.at, where);
  const fail = (message: string): CanonError => invalid(ERROR_CODE.MODULE_INVALID, message);

  if (typeof path !== 'string') throw fail(messages.modules.needsField(where, 'path'));

  const declared = [template, blocks, sameAs].filter((entry) => entry !== undefined).length;
  if (declared !== 1) throw fail(messages.modules.exactlyOneOf(where));
  if (template !== undefined && typeof template !== 'string') {
    throw fail(messages.modules.mustBeText(`${where}.template`));
  }
  if (sameAs !== undefined && (typeof sameAs !== 'string' || sameAs === '')) {
    throw fail(messages.modules.sameAsShape(where));
  }
  if (blocks !== undefined && !Array.isArray(blocks)) throw fail(messages.modules.mustBeList(`${where}.blocks`));
  if (assemble !== undefined && blocks === undefined) throw fail(messages.modules.assembleNeedsBlocks(where));
  if (assemble !== undefined && !ASSEMBLES.includes(assemble as Assemble)) {
    throw fail(messages.modules.mustBeOneOf(`${where}.assemble`, ASSEMBLES));
  }
  const conditions = validateConditions(file, where);
  if (typeof mode !== 'string' || !MODES.includes(mode as FileMode)) {
    throw fail(messages.modules.modeGot(where, MODES, String(mode)));
  }

  const parsedBlocks = blocks?.map((block, at) => validateBlock(block, `${where}.blocks[${at}]`));
  if (parsedBlocks?.some((block) => block.keepExisting !== undefined) && assemble !== ASSEMBLE.json) {
    throw fail(messages.modules.keepExistingNeedsJson(where));
  }

  return {
    path,
    ...(template === undefined ? {} : { template: template as string }),
    ...(parsedBlocks === undefined ? {} : { blocks: parsedBlocks }),
    ...(assemble === undefined ? {} : { assemble: assemble as Assemble }),
    ...(sameAs === undefined ? {} : { sameAs: sameAs as string }),
    ...conditions,
    ...(at === undefined ? {} : { at }),
    ...(source === undefined ? {} : { source }),
    mode: mode as FileMode,
  };
}

function validateCommand(raw: unknown, where: string): string[] {
  if (!stringList(raw) || raw.length === 0)
    throw invalid(ERROR_CODE.MODULE_INVALID, messages.modules.mustBeCommand(where));
  return raw;
}

function validateMachine(raw: unknown, kind: string, where: string): Machine | undefined {
  const at = `${where}: "machine"`;
  if (raw === undefined) {
    if (kind === MODULE_KIND.machine) throw invalid(ERROR_CODE.MODULE_INVALID, messages.modules.machineMissing(where));
    return undefined;
  }
  if (kind !== MODULE_KIND.machine) throw invalid(ERROR_CODE.MODULE_INVALID, messages.modules.machineKind(where));
  if (!isRecord(raw) || typeof raw.bin !== 'string' || raw.bin === '') {
    throw invalid(ERROR_CODE.MODULE_INVALID, messages.modules.machineShape(at));
  }
  if (typeof raw.scope !== 'string' || !MACHINE_SCOPES.includes(raw.scope)) {
    throw invalid(ERROR_CODE.MODULE_INVALID, messages.modules.mustBeOneOf(`${at}.scope`, [...MACHINE_SCOPES]));
  }
  if (raw.expects !== undefined && typeof raw.expects !== 'string') {
    throw invalid(ERROR_CODE.MODULE_INVALID, messages.modules.mustBeText(`${at}.expects`));
  }
  const perPlatform = (field: 'install' | 'upgrade'): Record<string, string[]> | undefined => {
    const found = raw[field];
    if (found === undefined) return undefined;
    if (!isRecord(found)) throw invalid(ERROR_CODE.MODULE_INVALID, messages.modules.mustBeObject(`${at}.${field}`));
    return Object.fromEntries(
      Object.entries(found).map(([platform, argv]) => [platform, validateCommand(argv, `${at}.${field}.${platform}`)]),
    );
  };
  const install = perPlatform('install');
  const upgrade = perPlatform('upgrade');

  return {
    bin: raw.bin,
    check: validateCommand(raw.check, `${at}.check`),
    scope: raw.scope as Machine['scope'],
    ...(raw.expects === undefined ? {} : { expects: raw.expects as string }),
    ...(install === undefined ? {} : { install }),
    ...(upgrade === undefined ? {} : { upgrade }),
    ...(raw.setup === undefined ? {} : { setup: validateCommand(raw.setup, `${at}.setup`) }),
  };
}

function validateEntries<T>(
  raw: unknown,
  where: string,
  parse: (entry: Record<string, unknown>, at: string) => T,
): T[] | undefined {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw)) throw invalid(ERROR_CODE.MODULE_INVALID, messages.modules.mustBeList(where));

  return raw.map((entry, index) => {
    const at = `${where}[${index}]`;
    if (!isRecord(entry)) throw invalid(ERROR_CODE.MODULE_INVALID, messages.modules.mustBeObject(at));
    return parse(entry, at);
  });
}

function validateScaffold(raw: unknown, kind: string, where: string): Scaffold | undefined {
  if (raw === undefined) return undefined;
  if (kind !== MODULE_KIND.foundation)
    throw invalid(ERROR_CODE.MODULE_INVALID, messages.modules.scaffoldNeedsFoundation(where));
  if (!isRecord(raw)) throw invalid(ERROR_CODE.MODULE_INVALID, messages.modules.mustBeObject(`${where}: "scaffold"`));

  return { run: validateCommand(raw.run, `${where}: "scaffold.run"`) };
}

function validateModule(raw: unknown, dir: string): CanonModule {
  const where = join(dir, FILE.module);
  const fail = (message: string): CanonError => invalid(ERROR_CODE.MODULE_INVALID, message);

  if (!isRecord(raw)) throw fail(messages.modules.mustBeObject(where));

  const value = raw;
  const need = (field: string): string => {
    const found = value[field];
    if (typeof found !== 'string' || found.length === 0) throw fail(messages.modules.missingField(where, field));
    return found;
  };
  const list = (field: string): string[] => {
    const found = value[field] ?? [];
    if (!stringList(found)) throw fail(messages.modules.mustBeTextList(`${where}: "${field}"`));
    return found;
  };
  const optionalString = (field: string): string | undefined => {
    const found = value[field];
    if (found === undefined) return undefined;
    if (typeof found !== 'string' || found.length === 0)
      throw fail(messages.modules.mustBeText(`${where}: "${field}"`));
    return found;
  };
  const optionalList = (field: string): string[] | undefined => (value[field] === undefined ? undefined : list(field));
  const optionalVariants = (): Record<string, string> | undefined => {
    const found = value.variants;
    if (found === undefined) return undefined;
    if (!isRecord(found)) throw fail(messages.modules.variantsShape(where));
    if (Object.values(found).some((entry) => typeof entry !== 'string')) {
      throw fail(messages.modules.variantsText(where));
    }
    return found as Record<string, string>;
  };
  const optionalBoolean = (field: string): boolean | undefined => {
    const found = value[field];
    if (found === undefined) return undefined;
    if (typeof found !== 'boolean') throw fail(messages.modules.mustBeBoolean(`${where}: "${field}"`));
    return found;
  };
  const optionalNumber = (field: string): number | undefined => {
    const found = value[field];
    if (found === undefined) return undefined;
    if (typeof found !== 'number') throw fail(messages.modules.mustBeNumeric(`${where}: "${field}"`));
    return found;
  };
  const optionalRecommended = (): true | string[] | undefined => {
    const found = value.recommended;
    if (found === undefined || found === true) return found;
    if (stringList(found)) return found;
    throw fail(messages.modules.recommendedShape(where));
  };

  // A library that only installs packages generates no files, and that is legitimate.
  const rawFiles = value.files ?? [];
  if (!Array.isArray(rawFiles)) throw fail(messages.modules.mustBeList(`${where}: "files"`));

  const files = rawFiles.map((entry, index) => validateFile(entry, index, where));

  const category = optionalString('category');
  const label = optionalString('label');
  const requiresAny = optionalList('requiresAny');
  const variants = optionalVariants();
  const bestFor = optionalString('bestFor');
  const order = optionalNumber('order');
  const recommended = optionalRecommended();
  const packages = optionalList('packages');
  const auto = optionalBoolean('auto');
  const exclusive = optionalString('exclusive');
  const source = validateSource(value.source, where);
  const kind = need('kind');
  if (!KIND_ORDER.includes(kind)) throw fail(messages.modules.mustBeOneOf(`${where}: "kind"`, [...KIND_ORDER]));
  const machine = validateMachine(value.machine, kind, where);
  const status = need('status');
  if (!STATUSES.includes(status as (typeof STATUSES)[number])) {
    throw fail(messages.modules.mustBeOneOf(`${where}: "status"`, STATUSES));
  }
  if (value.history === undefined) throw fail(messages.modules.missingField(where, 'history'));
  const history = validateEntries(value.history, `${where}: "history"`, validateTransition) ?? [];
  const reconsiderWhen = optionalString('reconsiderWhen');
  const scaffold = validateScaffold(value.scaffold, kind, where);
  const app = ((): App | undefined => {
    const found = value.app;
    if (found === undefined) return undefined;
    if (kind !== MODULE_KIND.foundation) throw fail(messages.modules.appNeedsFoundation(where));
    if (typeof found !== 'string' || !APPS.includes(found as App)) {
      throw fail(messages.modules.mustBeOneOf(`${where}: "app"`, APPS));
    }
    return found as App;
  })();
  const scaffoldArgs = validateEntries(value.scaffoldArgs, `${where}: "scaffoldArgs"`, (entry, at) => ({
    args: validateCommand(entry.args, `${at}.args`),
    ...validateConditions(entry, at),
  }));
  const commands = validateEntries(value.commands, `${where}: "commands"`, (entry, at) => {
    const flag = (field: 'afterState' | 'mayFail'): boolean | undefined => {
      if (entry[field] === undefined) return undefined;
      if (typeof entry[field] !== 'boolean')
        throw invalid(ERROR_CODE.MODULE_INVALID, messages.modules.mustBeBoolean(`${at}.${field}`));
      return entry[field] as boolean;
    };
    const { stage } = entry;
    if (stage !== undefined && !STAGE_ORDER.some((known) => known === stage)) {
      throw invalid(ERROR_CODE.MODULE_INVALID, messages.modules.mustBeOneOf(`${at}.stage`, STAGE_ORDER));
    }
    const afterState = flag('afterState');
    const mayFail = flag('mayFail');
    const place = validateAt(entry.at, at);
    return {
      run: validateCommand(entry.run, `${at}.run`),
      ...validateConditions(entry, at),
      ...(stage === undefined ? {} : { stage: stage as Stage }),
      ...(afterState === undefined ? {} : { afterState }),
      ...(mayFail === undefined ? {} : { mayFail }),
      ...(place === undefined ? {} : { at: place }),
    };
  });
  const proof = ((): string[][] | undefined => {
    const found = value.proof;
    if (found === undefined) return undefined;
    if (!Array.isArray(found)) throw fail(messages.modules.mustBeList(`${where}: "proof"`));
    return found.map((entry, index) => validateCommand(entry, `${where}: "proof"[${index}]`));
  })();
  const live = ((): LiveProof[] | undefined => {
    const found = value.live;
    if (found === undefined) return undefined;
    const at = `${where}: "live"`;
    if (!Array.isArray(found)) throw fail(messages.modules.mustBeList(at));
    const proofs = found.map((entry: unknown, index): LiveProof => {
      const here = `${at}[${index}]`;
      if (
        !isRecord(entry) ||
        typeof entry.name !== 'string' ||
        entry.name === '' ||
        typeof entry.case !== 'string' ||
        entry.case === ''
      ) {
        throw fail(messages.modules.liveShape(here));
      }
      const env = entry.env;
      if (!stringList(env) || env.length === 0 || env.some((name) => !LIVE_ENV_NAME.test(name))) {
        throw fail(messages.modules.liveEnv(here));
      }
      return { name: entry.name, case: entry.case, env, run: validateCommand(entry.run, `${here}.run`) };
    });
    if (new Set(proofs.map((proof) => proof.name)).size !== proofs.length) throw fail(messages.modules.liveNames(at));
    return proofs;
  })();
  const alsoInstalls = ((): CanonModule['alsoInstalls'] => {
    const found = value.alsoInstalls;
    if (found === undefined) return undefined;
    if (!isRecord(found) || Object.values(found).some((entry) => typeof entry !== 'string' || entry === '')) {
      throw fail(messages.modules.alsoInstallsShape(where));
    }
    return found as Record<string, string>;
  })();
  const resolvedVersion = ((): CanonModule['resolvedVersion'] => {
    const found = value.resolvedVersion;
    if (found === undefined) return undefined;
    if (!isRecord(found) || typeof found.by !== 'string' || found.by === '') {
      throw fail(messages.modules.resolvedVersionShape(where));
    }
    return { by: found.by };
  })();
  const remove = validateEntries(value.remove, `${where}: "remove"`, (entry, at) => {
    if (typeof entry.path !== 'string' || entry.path === '') {
      throw invalid(ERROR_CODE.MODULE_INVALID, messages.modules.mustBeText(`${at}.path`));
    }
    const place = validateAt(entry.at, at);
    return { path: entry.path, ...validateConditions(entry, at), ...(place === undefined ? {} : { at: place }) };
  });

  // `watch` may be empty but must exist: it proves someone thought about it.
  if (value.watch === undefined) throw fail(messages.modules.missingField(where, 'watch'));

  return {
    id: need('id'),
    kind: kind as CanonModule['kind'],
    status: status as CanonModule['status'],
    reason: need('reason'),
    provides: list('provides'),
    requires: list('requires'),
    conflicts: list('conflicts'),
    files,
    dir,
    ...(category !== undefined ? { category } : {}),
    ...(label !== undefined ? { label } : {}),
    ...(requiresAny !== undefined ? { requiresAny } : {}),
    ...(variants !== undefined ? { variants } : {}),
    ...(bestFor !== undefined ? { bestFor } : {}),
    ...(order !== undefined ? { order } : {}),
    ...(recommended !== undefined ? { recommended } : {}),
    ...(packages !== undefined ? { packages } : {}),
    ...(auto !== undefined ? { auto } : {}),
    ...(exclusive !== undefined ? { exclusive } : {}),
    ...(scaffold !== undefined ? { scaffold } : {}),
    ...(scaffoldArgs !== undefined ? { scaffoldArgs } : {}),
    ...(app !== undefined ? { app } : {}),
    ...(commands !== undefined ? { commands } : {}),
    ...(proof !== undefined ? { proof } : {}),
    ...(live !== undefined ? { live } : {}),
    ...(remove !== undefined ? { remove } : {}),
    ...(alsoInstalls !== undefined ? { alsoInstalls } : {}),
    ...(machine !== undefined ? { machine } : {}),
    ...(resolvedVersion !== undefined ? { resolvedVersion } : {}),
    reviewedAt: need('reviewedAt'),
    reviewEvery: need('reviewEvery'),
    watch: list('watch'),
    ...(source !== undefined ? { source } : {}),
    history,
    ...(reconsiderWhen !== undefined ? { reconsiderWhen } : {}),
  };
}

export function loadModules(canonRoot: string): Map<string, CanonModule> {
  const base = join(canonRoot, DIR.modules);
  const modules = new Map<string, CanonModule>();

  if (!existsSync(base)) {
    throw new CanonError(ERROR_CODE.CATALOG_MISSING, messages.modules.catalogMissing(base));
  }

  for (const entry of readdirSync(base, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;

    const dir = join(base, entry.name);
    const manifest = join(dir, FILE.module);
    if (!existsSync(manifest)) continue;

    const parsed = validateModule(JSON.parse(readFileSync(manifest, ENCODING)), dir);

    if (modules.has(parsed.id)) {
      throw new CanonError(ERROR_CODE.MODULE_DUPLICATE, messages.modules.moduleDuplicate(parsed.id));
    }

    modules.set(parsed.id, parsed);
  }

  return modules;
}

function validateRecipe(raw: unknown, file: string): Recipe {
  const fail = (problem: string): CanonError =>
    new CanonError(ERROR_CODE.RECIPE_INVALID, messages.errors.recipeInvalid(file, problem));
  if (!isRecord(raw)) throw fail('must be an object');

  for (const field of ['id', 'name', 'description'] as const) {
    if (typeof raw[field] !== 'string' || raw[field] === '') throw fail(`needs a text "${field}"`);
  }
  if (!STATUSES.includes(raw.status as (typeof STATUSES)[number]))
    throw fail(`"status" must be ${STATUSES.join(', ')}`);
  const topologies: string[] = Object.values(TOPOLOGY);
  if (typeof raw.topology !== 'string' || !topologies.includes(raw.topology)) {
    throw fail(`"topology" must be ${topologies.join(', ')}`);
  }
  if (!stringList(raw.modules) || raw.modules.length === 0) throw fail('"modules" must be a non-empty list of text');
  if (!stringList(raw.asks)) throw fail('"asks" must be a list of text');
  const rigors: string[] = Object.values(RIGOR);
  if (raw.rigor !== undefined && (typeof raw.rigor !== 'string' || !rigors.includes(raw.rigor))) {
    throw fail(`"rigor" must be ${rigors.join(', ')}`);
  }
  if (raw.retired !== undefined) {
    const { retired } = raw;
    if (!isRecord(retired) || typeof retired.at !== 'string' || typeof retired.reason !== 'string') {
      throw fail('"retired" needs a text "at" and a text "reason"');
    }
  }
  if (raw.status === STATUS.rejected && raw.retired === undefined) throw fail('a rejected recipe needs "retired"');
  return raw as Recipe;
}

export function loadRecipes(canonRoot: string): Map<string, Recipe> {
  const base = join(canonRoot, DIR.recipes);
  const recipes = new Map<string, Recipe>();

  if (!existsSync(base)) return recipes;

  for (const name of readdirSync(base)) {
    if (!name.endsWith(JSON_EXTENSION)) continue;
    const recipe = validateRecipe(JSON.parse(readFileSync(join(base, name), ENCODING)), name);
    recipes.set(recipe.id, recipe);
  }

  return recipes;
}

function validateCategory(raw: unknown, where: string, index: number): Category {
  const fail = (message: string): CanonError => invalid(ERROR_CODE.CATEGORY_INVALID, message);
  const subject = (field: string): string => `${where}: categories[${index}].${field}`;

  if (!isRecord(raw)) throw fail(messages.modules.categoryShape(where, index));

  const value = raw;
  const need = (field: string): string => {
    const found = value[field];
    if (typeof found !== 'string' || found.length === 0)
      throw fail(messages.modules.categoryNeeds(where, index, field));
    return found;
  };
  const needNumber = (field: string): number => {
    const found = value[field];
    if (typeof found !== 'number') throw fail(messages.modules.mustBeNumeric(subject(field)));
    return found;
  };
  const needBoolean = (field: string): boolean => {
    const found = value[field];
    if (typeof found !== 'boolean') throw fail(messages.modules.mustBeBoolean(subject(field)));
    return found;
  };
  const optionalList = (field: string): string[] | undefined => {
    const found = value[field];
    if (found === undefined) return undefined;
    if (!stringList(found)) throw fail(messages.modules.mustBeTextList(subject(field)));
    return found;
  };

  const area = need('area');
  if (!AREAS.includes(area as Area)) throw fail(messages.modules.mustBeOneOf(subject('area'), AREAS));

  const pivot = value.pivot;
  if (pivot !== undefined && typeof pivot !== 'boolean') throw fail(messages.modules.mustBeBoolean(subject('pivot')));

  const requires = optionalList('requires');
  const requiresAny = optionalList('requiresAny');
  const retired = validateRetired(value.retired, where, ERROR_CODE.CATEGORY_INVALID);

  return {
    id: need('id'),
    title: need('title'),
    area: area as Area,
    order: needNumber('order'),
    preselected: needBoolean('preselected'),
    ...(pivot !== undefined ? { pivot } : {}),
    ...(requires !== undefined ? { requires } : {}),
    ...(requiresAny !== undefined ? { requiresAny } : {}),
    ...(retired !== undefined ? { retired } : {}),
  };
}

export function loadCategories(canonRoot: string): Category[] {
  const path = join(canonRoot, FILE.categories);

  if (!existsSync(path)) {
    throw new CanonError(ERROR_CODE.CATEGORIES_MISSING, messages.modules.categoriesMissing(path));
  }

  const raw = JSON.parse(readFileSync(path, ENCODING)) as { categories?: unknown };
  if (!Array.isArray(raw.categories)) {
    throw new CanonError(ERROR_CODE.CATEGORY_INVALID, messages.modules.categoriesNotList(path));
  }

  const categories = raw.categories.map((entry, index) => validateCategory(entry, path, index));

  const seen = new Set<string>();
  for (const category of categories) {
    if (seen.has(category.id)) {
      throw new CanonError(ERROR_CODE.CATEGORY_DUPLICATE, messages.modules.categoryDuplicate(category.id));
    }
    seen.add(category.id);
  }

  return categories.sort((a, b) => a.order - b.order);
}

export type CatalogDefaults = { locale: string };

// What a catalog decides for every project it creates, kept beside its categories so the engine assumes no taste.
export function loadCatalogDefaults(canonRoot: string): CatalogDefaults {
  const path = join(canonRoot, FILE.categories);
  if (!existsSync(path)) {
    throw new CanonError(ERROR_CODE.CATEGORIES_MISSING, messages.modules.categoriesMissing(path));
  }
  const raw = JSON.parse(readFileSync(path, ENCODING)) as { defaults?: unknown };
  if (raw.defaults === undefined) return { locale: FALLBACK_LOCALE };
  if (typeof raw.defaults !== 'object' || raw.defaults === null || Array.isArray(raw.defaults)) {
    throw new CanonError(ERROR_CODE.CATEGORY_INVALID, messages.modules.defaultsShape(path));
  }
  const { locale = FALLBACK_LOCALE } = raw.defaults as { locale?: unknown };
  const known: string[] = Object.values(LOCALE);
  if (typeof locale !== 'string' || !known.includes(locale)) {
    throw new CanonError(ERROR_CODE.CATEGORY_INVALID, messages.modules.defaultLocale(path, String(locale), known));
  }
  return { locale };
}

export const byKind = (a: CanonModule, b: CanonModule): number =>
  KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind);

// A total order, so the same modules give the same files and commands whatever order they were chosen in.
export const byKindThenId = (a: CanonModule, b: CanonModule): number => byKind(a, b) || a.id.localeCompare(b.id);

export function satisfies(
  target: { requires?: string[]; requiresAny?: string[]; unless?: string[] },
  capabilities: Set<string>,
): boolean {
  const all = (target.requires ?? []).every((capability) => capabilities.has(capability));
  const any = target.requiresAny === undefined || target.requiresAny.some((capability) => capabilities.has(capability));
  const none = (target.unless ?? []).every((capability) => !capabilities.has(capability));
  return all && any && none;
}

// A path has one owner, unless several modules contribute blocks with the same assemble and mode: those add up.
// A path is claimed once for the root and once for an app: the two land in different folders in a monorepo.
// Only an entry that applies to the project claims anything: two templates for `playwright.config.ts`, one for each
// framework, are one claim in any project, because the planner reads the same conditions.
export function checkFileClaims(
  modules: CanonModule[],
  capabilities: Set<string>,
  keep: (file: ModuleFile) => boolean = () => true,
): void {
  const claims = new Map<string, { module: string; file: ModuleFile }[]>();
  for (const module of modules) {
    for (const file of module.files.filter((entry) => keep(entry) && satisfies(entry, capabilities))) {
      const key = `${file.at ?? ''}:${file.path}`;
      claims.set(key, [...(claims.get(key) ?? []), { module: module.id, file }]);
    }
  }

  for (const claimants of claims.values()) {
    const path = claimants[0]?.file.path ?? '';
    const [first, second] = claimants;
    if (first === undefined || second === undefined) continue;

    const sums = claimants.every(
      ({ file }) =>
        file.blocks !== undefined &&
        (file.assemble ?? ASSEMBLE.markdown) === (first.file.assemble ?? ASSEMBLE.markdown) &&
        file.mode === first.file.mode,
    );
    // The one other shape: a single skeleton (`template`) and any number of slot fillers, all in the same mode.
    const owners = claimants.filter(({ file }) => file.template !== undefined);
    const slotted =
      owners.length === 1 &&
      claimants.every(({ file }) => file.mode === first.file.mode) &&
      claimants.every(({ file }) => file.template !== undefined || file.assemble === ASSEMBLE.slots);
    if (!sums && !slotted) {
      throw new CanonError(
        ERROR_CODE.FILE_DOUBLE_OWNER,
        messages.modules.doubleOwner(path, first.module, second.module),
      );
    }
  }
}

// `systemCapabilities` is what the project is without a module providing it: the chosen rigor.
export function resolveSelection(
  ids: string[],
  catalog: Map<string, CanonModule>,
  systemCapabilities: Set<string> = new Set(),
  topology: string = TOPOLOGY.singleApp,
): CanonModule[] {
  const selected: CanonModule[] = [];

  for (const id of ids) {
    const found = catalog.get(id);
    if (found === undefined) {
      throw new CanonError(ERROR_CODE.MODULE_UNKNOWN, messages.modules.moduleUnknown(id));
    }
    selected.push(found);
  }

  // A monorepo has one scaffold per app: two apps with the same `app` are `APP_DOUBLE`, checked where the contexts are built.
  const [firstScaffold, secondScaffold] = selected.filter((module) => module.scaffold !== undefined);
  if (topology !== TOPOLOGY.monorepo && firstScaffold !== undefined && secondScaffold !== undefined) {
    throw new CanonError(
      ERROR_CODE.SCAFFOLD_DOUBLE,
      messages.modules.scaffoldDouble(firstScaffold.id, secondScaffold.id),
    );
  }

  const provided = new Set([...selected.flatMap((module) => module.provides), ...systemCapabilities]);

  for (const module of selected) {
    for (const capability of module.requires) {
      if (!provided.has(capability)) {
        throw new CanonError(ERROR_CODE.MODULE_UNSATISFIED, messages.modules.unsatisfied(module.id, capability));
      }
    }
    for (const capability of module.conflicts) {
      if (provided.has(capability)) {
        throw new CanonError(ERROR_CODE.MODULE_CONFLICT, messages.modules.conflict(module.id, capability));
      }
    }
  }

  // In a monorepo the files of different apps land in different folders, so the claims are judged per context (see `buildContexts`).
  if (topology !== TOPOLOGY.monorepo) {
    const hasScaffold = selected.some((module) => module.scaffold !== undefined);
    checkFileClaims(selected, new Set([...provided, ...(hasScaffold ? [CAPABILITY.scaffold] : [])]));
  }

  const claims = new Map<string, ModuleFile>();
  for (const module of selected) {
    for (const file of module.files) claims.set(`${file.at ?? ''}:${file.path}`, file);
  }

  for (const module of selected) {
    for (const file of module.files) {
      if (file.sameAs === undefined) continue;
      const target = claims.get(`${file.at ?? ''}:${file.sameAs}`) ?? claims.get(`:${file.sameAs}`);
      if (target === undefined || target.sameAs !== undefined) {
        throw new CanonError(
          ERROR_CODE.SAMEAS_INVALID,
          messages.modules.sameAsInvalid(file.path, module.id, file.sameAs),
        );
      }
    }
  }

  return selected;
}
