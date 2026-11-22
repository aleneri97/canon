import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { CategoryWithOptions } from './catalog.ts';
import { autoModules, loadCatalog, SYSTEM_CAPABILITIES } from './catalog.ts';
import type { Position } from './catalog-category.ts';
import { orderFor, slotBefore } from './catalog-category.ts';
import type { Change, FileWrite } from './catalog-changes.ts';
import { applyChanges, describeChanges, materialize, sameConditions } from './catalog-changes.ts';
import {
  dependencyBlock,
  PART,
  type Part,
  partName,
  skeletonFor,
  templateValueFor,
  templateValueProblem,
  usedTemplateValues,
} from './catalog-files.ts';
import { matrixEntriesOf, recipeCase, recipeEntry, samePair, selectionProblem } from './catalog-matrix.ts';
import type { OpenItem } from './catalog-open.ts';
import {
  conditionCapabilities,
  isCapability,
  openChanges,
  openTargets,
  ownCapability,
  unconditionedTargets,
  widenConditions,
} from './catalog-open.ts';
import { packageChanges } from './catalog-packages.ts';
import type { EvidenceReport } from './catalog-status.ts';
import {
  evidenceFor,
  evidenceLabel,
  findRejected,
  rejectionLines,
  transitionChanges,
  versionOf,
} from './catalog-status.ts';
import {
  ANSWER,
  AREA,
  type Area,
  ASSEMBLE,
  AT_ROOT,
  CAPABILITY,
  CAPABILITY_SEPARATOR,
  CHANNEL,
  CORE_MODULE,
  DEFAULT_RECIPE,
  DIR,
  ENCODING,
  FILE,
  type FileMode,
  INDENT,
  JSON_EXTENSION,
  MATRIX_LIST,
  type MatrixList,
  MODE,
  MODULE_KIND,
  PACKAGE_CHANNEL,
  PACKAGE_JSON,
  PACKAGE_SOURCE,
  PREVIEW_DIR,
  REVIEW_EVERY_DEFAULT,
  RIGOR,
  STATUS,
  SYMBOL,
  TOOL_SOURCE_PREFIX,
  TOPOLOGY,
  VERSION_PLACEHOLDER,
  VERSION_SECTION,
  VERSIONS_GUIDE,
} from './constants.ts';
import { CanonError, formatJson, gitUserName, today, ui } from './core.ts';
import { writeCatalogFiles } from './engine.ts';
import type { MatrixSpec } from './matrix.ts';
import { loadMatrixSpec, loadResults } from './matrix.ts';
import { changedCases, selectCases } from './matrix-run.ts';
import { messages } from './messages.ts';
import type { CanonModule, ModuleFile, Recipe } from './modules.ts';
import { loadCategories, loadModules, loadRecipes } from './modules.ts';
import type { Choice } from './prompt.ts';
import { BACK, input, multiSelect, QUIT, screen, select } from './prompt.ts';
import { slotNames } from './slots.ts';
import { loadVersions } from './versions.ts';

type Result = 'done' | 'back' | 'quit';
type Move = 'next' | 'back' | 'quit';

// `categories` is reloaded after every write, so it lives here and not in a module constant.
type Ctx = {
  root: string;
  categories: CategoryWithOptions[];
  written: string[];
  saved: string[];
  printed: string[];
};

type NewCategory = { id: string; title: string; area: Area; order: number; preselected: boolean; requires: string[] };

type ImpactLine = { level: 'warn' | 'info' | 'ok'; text: string; orphan: boolean };

const { catalog: text } = messages;

const OPTION = {
  reopen: 'reopen',
  different: 'different',
  go: 'go',
  pick: 'pick',
  write: 'write',
  preview: 'preview',
  discard: 'discard',
  print: 'print',
  back: 'back',
  quit: 'quit',
  none: 'none',
  all: 'all',
  ui: 'ui',
  api: 'api',
  other: 'other',
  add: 'add',
  only: 'only',
  yes: 'yes',
  no: 'no',
  newCategory: '__new__',
  typeAnother: '__type__',
  first: '__first__',
  watchAdd: '__add__',
} as const;

const ACTION = { add: 'add', retire: 'retire', modify: 'modify' } as const;

// How canon matrix tests a recipe: one case that creates it as it is, or a base that varies every category.
const COVERAGE = { case: 'case', base: 'base' } as const;

const TARGET = {
  library: 'library',
  category: 'category',
  skill: 'skill',
  rule: 'rule',
  recommended: 'recommended',
  status: 'status',
  version: 'version',
  biome: 'biome',
  template: 'template',
  manifest: 'manifest',
  open: 'open',
  file: 'file',
  tool: 'tool',
  matrixCase: 'matrix-case',
  recipe: 'recipe',
} as const;

// Skills are files of the agents module that declare `source`; there is one agent decision and skills join it.
const AGENTS_MODULE = 'agent-workflow';
const SKILLS_DIR = '.claude/skills';
const SKILL_FILE = 'SKILL.md';
const SKILL_TEMPLATES = 'skills';
const SOURCE_REF_PLACEHOLDER = '<commit>';
const HEADING = '#';
const FENCE = '```';
const ROUTE_SEPARATOR = ':';
const BLOCK_EXTENSION = /\.md$/;
const LEADING_NUMBER = /^\d+-/;
const TRAILING_VERSION = /\s+\d+(\.\d+)*$/;
const DEFAULT_LICENSE = 'MIT';

const AREAS: Choice[] = Object.values(AREA).map((area) => ({ value: area, label: text.areas[area] }));

// `by` on a history transition: never blocks the wizard on a missing git identity.
const historyAuthor = (): string => gitUserName() ?? text.unknownUser;

const allOptions = (ctx: Ctx): { option: CanonModule; category: CategoryWithOptions }[] =>
  ctx.categories.flatMap((category) => category.options.map((option) => ({ option, category })));

function providersOf(ctx: Ctx, capability: string, except?: string): CanonModule[] {
  return allOptions(ctx)
    .map(({ option }) => option)
    .filter((option) => option.id !== except && (option.provides ?? []).includes(capability));
}

// Every module counts, not only menu options: `email-core` provides `mail` and has no category.
function knownCapabilities(ctx: Ctx): string[] {
  const provided = [...loadModules(ctx.root).values()].flatMap((module) => module.provides);
  return [...new Set([...provided, ...SYSTEM_CAPABILITIES])].sort();
}

const capabilityChoice = (known: string[], capability: string): Choice => ({
  value: capability,
  label: capability,
  ...(known.includes(capability) ? {} : { hint: text.capability.nobodyProvides }),
});

// Validates instead of trusting: a typo here would be a capability nothing ever provides.
async function typeCapability(taken: string[]): Promise<string> {
  let warning: string[] = [];
  for (;;) {
    const value = await input(text.capability.type, {
      hint: text.capability.typeHint,
      required: true,
      preamble: warning,
    });
    if (value === BACK) return BACK;
    const typed = value.trim();
    if (isCapability(typed) && !taken.includes(typed)) return typed;
    const problem = isCapability(typed) ? text.capability.taken(typed) : text.capability.invalid(typed);
    warning = [ui.warn(`${INDENT}${problem}`)];
  }
}

// A capability can be typed before its provider exists (G7): `email-core` requires what its alternatives will provide.
async function pickCapabilities(
  ctx: Ctx,
  question: string,
  options: { initial?: string[]; suggested?: string[]; except?: string[]; preamble?: string[] } = {},
): Promise<string[]> {
  let chosen = options.initial ?? [];
  const typed: string[] = [];

  for (;;) {
    const known = knownCapabilities(ctx);
    const except = options.except ?? [];
    const suggested = options.suggested ?? [];
    // Suggestions lead the list: among sixty capabilities they would be lost in alphabetical order.
    const rest = [...new Set([...known.filter((c) => !except.includes(c)), ...chosen, ...typed])]
      .filter((capability) => !suggested.includes(capability))
      .sort();
    const listed = [...suggested, ...rest];
    const picked = await multiSelect(
      question,
      [
        ...listed.map((capability) => capabilityChoice(known, capability)),
        { value: OPTION.typeAnother, label: text.capability.typeAnother, hint: text.capability.typeAnotherHint },
      ],
      { initial: chosen, back: true, ...(options.preamble ? { preamble: options.preamble } : {}) },
    );
    if (picked[0] === BACK) return [BACK];

    const kept = picked.filter((value) => value !== OPTION.typeAnother);
    if (kept.length === picked.length) return kept;

    const value = await typeCapability(listed);
    chosen = value === BACK ? kept : [...kept, value];
    if (value !== BACK) typed.push(value);
  }
}

async function pickCapability(ctx: Ctx, question: string, except: string[]): Promise<string> {
  const known = knownCapabilities(ctx).filter((capability) => !except.includes(capability));
  const answer = await select(
    question,
    [
      ...known.map((capability) => ({ value: capability, label: capability })),
      { value: OPTION.typeAnother, label: text.capability.typeAnother, hint: text.capability.typeAnotherHint },
    ],
    { back: true },
  );
  if (answer.value !== OPTION.typeAnother) return answer.value;
  return typeCapability(except);
}

const recipesUsing = (ctx: Ctx, moduleId: string): { id: string; name: string }[] =>
  [...loadRecipes(ctx.root).values()].filter((recipe) => recipe.modules.includes(moduleId));

function renderImpact(line: ImpactLine): string {
  const marker =
    line.level === 'warn' ? ui.warn(SYMBOL.alert) : line.level === 'ok' ? ui.ok(SYMBOL.check) : ui.dim(SYMBOL.bullet);
  return `${marker} ${line.text}`;
}

function impactOf(ctx: Ctx, target: CanonModule, category: CategoryWithOptions): ImpactLine[] {
  const { impact } = text;
  const lines: ImpactLine[] = [];

  const orphaned = (target.provides ?? []).filter(
    (capability) => !SYSTEM_CAPABILITIES.has(capability) && providersOf(ctx, capability, target.id).length === 0,
  );

  for (const capability of orphaned) {
    const needsIt = (entry: { requires?: string[]; requiresAny?: string[] }): boolean =>
      (entry.requires ?? []).includes(capability) ||
      (entry.requiresAny?.includes(capability) === true &&
        entry.requiresAny.every((other) => other === capability || providersOf(ctx, other, target.id).length === 0));

    const categories = ctx.categories
      .filter((candidate) => needsIt(candidate))
      .map((c) => impact.affectedCategory(c.title));
    const options = allOptions(ctx)
      .filter(({ option }) => needsIt(option))
      .map(({ option, category: owner }) => impact.affectedOption(option.label ?? option.id, owner.title));
    const skills = autoModules(ctx.root)
      .filter((skill) => needsIt(skill))
      .map((skill) => skill.label ?? skill.id);

    const affected = [...categories, ...options, ...skills];
    lines.push(
      affected.length === 0
        ? { level: 'info', text: impact.onlyProviderUnneeded(capability), orphan: true }
        : { level: 'warn', text: impact.onlyProvider(capability, affected), orphan: true },
    );
  }

  const rest = category.options.filter((option) => option.id !== target.id);
  const sameContext = (option: CanonModule): boolean =>
    JSON.stringify(option.requires ?? []) === JSON.stringify(target.requires ?? []) &&
    JSON.stringify(option.requiresAny ?? []) === JSON.stringify(target.requiresAny ?? []);

  if (rest.length === 0) {
    lines.push({ level: 'warn', text: impact.emptyCategory(category.title), orphan: false });
  } else if (
    target.recommended === true &&
    // Another recommended option only fills the gap if it shows up in the same cases.
    !rest.some((option) => option.recommended === true && sameContext(option))
  ) {
    lines.push({
      level: 'warn',
      text: impact.noRecommended(
        category.title,
        rest.map((option) => option.label ?? option.id),
      ),
      orphan: false,
    });
  } else if (Array.isArray(target.recommended)) {
    lines.push({ level: 'warn', text: impact.wasRecommendedIn(target.recommended, category.title), orphan: false });
  }

  const recipes = recipesUsing(ctx, target.id);
  lines.push(
    recipes.length === 0
      ? { level: 'info', text: impact.noRecipe, orphan: false }
      : { level: 'warn', text: impact.usedByRecipes(recipes.map((recipe) => recipe.name)), orphan: false },
  );

  lines.push({ level: 'info', text: impact.projectsUntouched, orphan: false });

  if (!lines.some((line) => line.level === 'warn')) {
    lines.unshift({ level: 'ok', text: impact.nothingDepends, orphan: false });
  }

  return lines;
}

// A step that does not apply returns `skip` and is passed over in the direction of travel, so Esc never bounces off a step that was not shown.
type Step = () => Promise<Move | 'skip'>;

async function wizard(steps: Step[]): Promise<Result> {
  let index = 0;
  let direction: 1 | -1 = 1;

  while (index < steps.length) {
    if (index < 0) return 'back';
    const outcome = await (steps[index] as Step)();
    if (outcome === 'quit') return 'quit';
    if (outcome === 'back') direction = -1;
    else if (outcome === 'next') direction = 1;
    index += direction;
  }

  return 'done';
}

const answered = (value: string): Move => (value === BACK ? 'back' : value === QUIT ? 'quit' : 'next');

const slug = (value: string): string =>
  value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

// A duplicate found on the confirmation screen would mean redoing five questions to change one word.
async function askId(
  question: string,
  hint: string,
  initial: string,
  exists: (id: string) => boolean,
): Promise<string> {
  let warning: string | undefined;
  let current = initial;

  for (;;) {
    const value = await input(question, { initial: current, hint: warning ?? hint, required: true });
    if (value === BACK) return BACK;

    const id = slug(value);
    if (!exists(id)) return id;

    warning = text.idTaken(id);
    current = id;
  }
}

async function notice(title: string, lines: string[]): Promise<Result> {
  const answer = await select(
    title,
    [
      { value: OPTION.back, label: text.back, recommended: true },
      { value: OPTION.quit, label: text.quit },
    ],
    { preamble: ['', ...lines.map((line) => `${INDENT}${INDENT}${line}`)], back: true },
  );
  return answer.value === QUIT || answer.value === OPTION.quit ? 'quit' : 'back';
}

// Changes are computed before asking (`materialize` without writing), so a duplicate id is reported here and not after "Write".
// `readOnly` shows the preview and says why, instead of writing something that would not work.
async function confirmChanges(
  ctx: Ctx,
  title: string,
  changes: Change[],
  next: readonly string[],
  readOnly?: string,
): Promise<Result> {
  let files: FileWrite[];
  try {
    files = materialize(ctx.root, changes);
  } catch (error) {
    if (error instanceof CanonError) return notice(text.notice.cannotApply, [error.message]);
    throw error;
  }

  const body = [
    '',
    ...describeChanges(changes).flatMap((view) => [
      `${INDENT}${ui.accent(view.path)}${view.note === undefined ? '' : ui.dim(`${INDENT}${view.note}`)}`,
      ...view.lines.map((line) => `${INDENT}${INDENT}${ui.dim(line)}`),
      '',
    ]),
    ...(readOnly === undefined ? [] : [`${INDENT}${ui.warn(readOnly)}`, '']),
    ...(next.length === 0
      ? []
      : [`${INDENT}${ui.bold(text.confirm.remaining)}`, ...next.map((line) => `${INDENT}${INDENT}${line}`)]),
  ];

  const answer = await select(
    title,
    [
      ...(readOnly === undefined ? [{ value: OPTION.write, ...text.confirm.write, recommended: true }] : []),
      { value: OPTION.preview, ...text.confirm.preview, recommended: readOnly !== undefined },
      { value: OPTION.discard, label: text.confirm.discard },
    ],
    { preamble: body, back: true },
  );

  if (answer.value === BACK) return 'back';
  if (answer.value === QUIT) return 'quit';

  if (answer.value === OPTION.write) {
    try {
      ctx.written.push(...applyChanges(ctx.root, changes));
      ctx.categories = loadCatalog(ctx.root);
    } catch (error) {
      if (error instanceof CanonError) return notice(text.notice.nothingWritten, [error.message]);
      throw error;
    }
  }

  if (answer.value === OPTION.preview) {
    const previews = files.map((file) => ({ path: join(PREVIEW_DIR, file.path), content: file.content }));
    writeCatalogFiles(process.cwd(), previews);
    ctx.saved.push(...previews.map((file) => file.path));
  }

  return 'done';
}

async function pickArea(state: { area?: Area }, question: string): Promise<Move> {
  const answer = await select(question, AREAS, { back: true, ...(state.area ? { initial: state.area } : {}) });
  if (answer.value !== BACK && answer.value !== QUIT) state.area = answer.value as Area;
  return answered(answer.value);
}

async function pickCategory(
  ctx: Ctx,
  state: { area?: Area; category?: string },
  question: string,
  allowNew: boolean,
): Promise<Move> {
  const choices: Choice[] = ctx.categories
    .filter((category) => category.area === state.area)
    .map((category) => ({
      value: category.id,
      label: category.title,
      hint: [text.optionCount(category.options.length), category.preselected ? text.arrivesActivated : undefined]
        .filter(Boolean)
        .join(` ${SYMBOL.bullet} `),
    }));
  if (allowNew) choices.push({ value: OPTION.newCategory, label: text.newCategoryChoice });

  const answer = await select(question, choices, {
    back: true,
    ...(state.category ? { initial: state.category } : {}),
  });
  if (answer.value !== BACK && answer.value !== QUIT) state.category = answer.value;
  return answered(answer.value);
}

async function pickOption(ctx: Ctx, state: { category?: string; option?: string }, question: string): Promise<Move> {
  const category = ctx.categories.find((candidate) => candidate.id === state.category) as CategoryWithOptions;
  const answer = await select(
    question,
    category.options.map((option) => ({
      value: option.id,
      label: option.label ?? option.id,
      hint: [
        option.recommended === true
          ? text.recommendedTag
          : Array.isArray(option.recommended)
            ? text.sometimesRecommended
            : '',
        option.bestFor,
      ]
        .filter(Boolean)
        .join(` ${SYMBOL.bullet} `),
    })),
    { back: true, ...(state.option ? { initial: state.option } : {}) },
  );
  if (answer.value !== BACK && answer.value !== QUIT) state.option = answer.value;
  return answered(answer.value);
}

function categoryEntry(category: NewCategory): Record<string, unknown> {
  return {
    id: category.id,
    title: category.title,
    area: category.area,
    order: category.order,
    preselected: category.preselected,
    ...(category.requires.length > 0 ? { requires: category.requires } : {}),
  };
}

// Retired categories keep their numbers, so they count for the gap even though they are not offered as neighbours.
async function pickPosition(
  ctx: Ctx,
  area: Area,
  question: string,
  options: { self?: string; initial?: string } = {},
): Promise<number | Result> {
  const { position: words } = text;
  const slots = loadCategories(ctx.root)
    .filter((category) => category.area === area)
    .map((category) => ({ id: category.id, order: category.order }));
  const shown = ctx.categories
    .filter((category) => category.area === area && category.id !== options.self)
    .sort((a, b) => a.order - b.order);
  const last = shown.at(-1)?.id;
  let warning: string[] = [];

  for (;;) {
    const answer = await select(
      question,
      [
        { value: OPTION.first, label: words.first, hint: words.orderHint(shown[0]?.order ?? 0) },
        ...shown.map((category) => ({
          value: category.id,
          label: words.after(category.title),
          hint: words.orderHint(category.order),
          recommended: options.initial === undefined && category.id === last,
        })),
      ],
      { back: true, preamble: warning, ...((options.initial ?? last) ? { initial: options.initial ?? last } : {}) },
    );
    if (answer.value === BACK) return 'back';
    if (answer.value === QUIT) return 'quit';

    const position: Position = answer.value === OPTION.first ? { first: true } : { after: answer.value };
    const order = orderFor(slots, position, options.self);
    if (order !== undefined) return order;
    warning = ['', `${INDENT}${ui.warn(words.noRoom(answer.label))}`];
  }
}

async function addCategory(ctx: Ctx, preset: { area?: Area } = {}, chained = false): Promise<NewCategory | Result> {
  const { category: words } = text;
  const state: Partial<NewCategory> & { area?: Area } = { area: preset.area, requires: [] };
  const taken = new Set(loadCategories(ctx.root).map((category) => category.id));

  const result = await wizard([
    async () => (preset.area !== undefined ? 'skip' : pickArea(state, words.pickArea)),
    async () => {
      const value = await input(words.name, { initial: state.title ?? '', hint: words.nameHint, required: true });
      if (value !== BACK) {
        state.title = value;
        state.id = state.id ?? slug(value);
      }
      return answered(value);
    },
    async () => {
      const id = await askId(words.id, words.idHint, state.id ?? '', (candidate) => taken.has(candidate));
      if (id !== BACK) state.id = id;
      return answered(id);
    },
    async () => {
      const order = await pickPosition(ctx, state.area as Area, words.position);
      if (typeof order === 'number') {
        state.order = order;
        return 'next';
      }
      return order === 'quit' ? 'quit' : 'back';
    },
    async () => {
      const answer = await select(
        words.activated,
        [
          { value: OPTION.no, ...words.activatedNo, recommended: true },
          { value: OPTION.yes, ...words.activatedYes },
        ],
        { back: true },
      );
      if (answer.value === OPTION.yes || answer.value === OPTION.no) state.preselected = answer.value === OPTION.yes;
      return answered(answer.value);
    },
    async () => {
      const picked = await pickCapabilities(ctx, words.when, {
        initial: state.requires ?? [],
        preamble: [ui.dim(`${INDENT}${words.whenHint}`)],
      });
      if (picked[0] === BACK) return 'back';
      state.requires = picked;
      return 'next';
    },
  ]);

  if (result !== 'done') return result;

  const category = state as NewCategory;
  if (chained) return category;

  const entry = categoryEntry(category);

  const then = await select(
    words.emptyTitle,
    [
      { value: OPTION.add, label: words.addFirst, recommended: true },
      { value: OPTION.only, label: words.onlyCategory },
    ],
    {
      back: true,
      preamble: [
        '',
        ...formatJson(entry)
          .trimEnd()
          .split('\n')
          .map((line) => `${INDENT}${INDENT}${ui.dim(line)}`),
      ],
    },
  );

  if (then.value === BACK) return 'back';
  if (then.value === QUIT) return 'quit';
  if (then.value === OPTION.add) return addModule(ctx, category);

  return confirmChanges(ctx, words.title, [{ kind: 'new-category', entry }], words.next);
}

const guideFor = (label: string, id: string, categoryTitle: string, reason: string): string => {
  const { guide } = text.library;
  return [
    guide.title(label),
    '',
    guide.whatItIs,
    '',
    guide.description(id, categoryTitle, reason),
    '',
    guide.howToChange,
    '',
    ...guide.steps(id),
    '',
    guide.verify,
    '',
    '    pnpm test',
    '    pnpm demo create demo --dry-run',
    '',
  ].join('\n');
};

const skillFiles = (ctx: Ctx): ModuleFile[] =>
  (loadModules(ctx.root).get(AGENTS_MODULE)?.files ?? []).filter((file) => file.source !== undefined);

const skillName = (file: ModuleFile): string => file.path.split('/').at(-2) ?? file.path;

const skillSkeleton = (name: string, repo: string): string =>
  [
    '---',
    `name: ${name}`,
    `description: ${text.skill.descriptionPending}`,
    '---',
    '',
    `${HEADING} ${name}`,
    '',
    text.skill.bodyPending(repo),
    '',
  ].join('\n');

async function addModule(ctx: Ctx, fixedCategory?: NewCategory): Promise<Result> {
  const { library: words } = text;
  const state: {
    area?: Area;
    category?: string;
    newCategory?: NewCategory;
    label?: string;
    id?: string;
    pkg?: string;
    requires: string[];
    provides?: string[];
    bestFor?: string;
    reason?: string;
    reopen?: string;
    reopenReason?: string;
    wire?: boolean;
    channel?: string;
    values: Record<string, string>;
  } = { requires: [], values: {} };

  if (fixedCategory !== undefined) {
    state.newCategory = fixedCategory;
    state.area = fixedCategory.area;
    state.category = fixedCategory.id;
  }

  const existing = loadModules(ctx.root);
  const takenModules = new Set(existing.keys());
  const dismissed = new Set<string>();
  // Once someone chooses to reopen a rejected module, nothing else about a new one is asked.
  const unlessReopen =
    (step: Step): Step =>
    async () =>
      state.reopen === undefined ? step() : 'skip';

  // Adding something already rejected is the moment the reason is worth showing: by id, package or binary.
  const rejectedCheck: Step = unlessReopen(async () => {
    const probe = {
      id: state.id ?? '',
      packages: (state.pkg ?? '').split(/[\s,]+/).filter(Boolean),
      bins: [slug((state.label ?? '').replace(TRAILING_VERSION, ''))],
    };
    const match = findRejected(existing.values(), probe).find((module) => !dismissed.has(module.id));
    if (match === undefined) return 'skip';

    const { rejectedBefore: before } = text;
    const answer = await select(
      before.title(match.label ?? match.id),
      [
        { value: OPTION.reopen, label: before.reopen, hint: before.reopenHint },
        { value: OPTION.different, label: before.different },
      ],
      { back: true, preamble: ['', ...rejectionLines(match).map((line) => `${INDENT}${INDENT}${line}`)] },
    );
    if (answer.value === OPTION.reopen) state.reopen = match.id;
    if (answer.value === OPTION.different) dismissed.add(match.id);
    return answered(answer.value);
  });

  const listedVersions = loadVersions(ctx.root).packages as Record<string, { templateValue?: string }>;
  // Packages that already have a version keep its entry: their channel and templateValue are not asked again.
  const newPackages = (): string[] =>
    (state.pkg ?? '')
      .split(/[\s,]+/)
      .filter(Boolean)
      .filter((name) => listedVersions[name] === undefined);

  const categoryOf = (): { title: string; options: CanonModule[]; pivot?: boolean } =>
    state.newCategory !== undefined && state.category === state.newCategory.id
      ? { title: state.newCategory.title, options: [] }
      : (ctx.categories.find((category) => category.id === state.category) as CategoryWithOptions);

  const result = await wizard([
    async () => (fixedCategory ? 'skip' : pickArea(state, words.pickArea)),
    async () => {
      if (fixedCategory !== undefined) return 'skip';
      for (;;) {
        const outcome = await pickCategory(ctx, state, words.pickCategory, true);
        if (outcome !== 'next' || state.category !== OPTION.newCategory) return outcome;
        // Creating the category is a detour: Esc inside it returns to this list.
        const created = await addCategory(ctx, { area: state.area }, true);
        if (created === 'quit') return 'quit';
        if (typeof created === 'object') {
          state.newCategory = created;
          state.category = created.id;
          return 'next';
        }
        state.category = undefined;
      }
    },
    async () => {
      const value = await input(words.name, { initial: state.label ?? '', hint: words.nameHint, required: true });
      if (value !== BACK) {
        state.label = value;
        state.id = `${state.category}-${slug(value.replace(TRAILING_VERSION, ''))}`;
      }
      return answered(value);
    },
    rejectedCheck,
    unlessReopen(async () => {
      const id = await askId(words.id, words.idHint, state.id ?? '', (candidate) => takenModules.has(candidate));
      if (id !== BACK) state.id = id;
      return answered(id);
    }),
    unlessReopen(async () => {
      const value = await input(words.packages, { initial: state.pkg ?? '', hint: words.packagesHint });
      if (value !== BACK) state.pkg = value;
      return answered(value);
    }),
    rejectedCheck,
    unlessReopen(async () => {
      const inherited =
        ctx.categories.find((category) => category.id === state.category)?.requires ??
        state.newCategory?.requires ??
        [];
      const picked = await pickCapabilities(ctx, words.needs, {
        initial: state.requires,
        except: inherited,
        preamble: [ui.dim(`${INDENT}${words.categoryAsks(inherited)}`), ui.dim(`${INDENT}${words.needsExample}`)],
      });
      if (picked[0] === BACK) return 'back';
      state.requires = picked;
      return 'next';
    }),
    unlessReopen(async () => {
      const name = slug((state.label ?? '').replace(TRAILING_VERSION, ''));
      // Offered, never marked: most libraries provide nothing, and a capability nobody needs is noise.
      const suggested =
        state.category === undefined ? [] : [state.category, `${state.category}${CAPABILITY_SEPARATOR}${name}`];
      const picked = await pickCapabilities(ctx, words.provides, {
        initial: state.provides ?? [],
        suggested,
        preamble: [ui.dim(`${INDENT}${words.providesHint}`)],
      });
      if (picked[0] === BACK) return 'back';
      state.provides = picked;
      return 'next';
    }),
    unlessReopen(async () => {
      const others = categoryOf().options.length;
      const value = await input(words.bestFor, {
        initial: state.bestFor ?? '',
        hint: others === 0 ? words.bestForAlone : words.bestForCompeting(others),
        required: others > 0,
      });
      if (value !== BACK) state.bestFor = value;
      return answered(value);
    }),
    unlessReopen(async () => {
      const value = await input(words.reason, {
        initial: state.reason ?? '',
        hint: words.reasonHint,
        required: true,
      });
      if (value !== BACK) state.reason = value;
      return answered(value);
    }),
    unlessReopen(async () => {
      if ((state.pkg ?? '').trim() === '') return 'skip';
      const answer = await select(
        words.wire,
        [
          { value: OPTION.yes, ...words.wireYes, recommended: true },
          { value: OPTION.no, ...words.wireNo },
        ],
        { back: true, ...(state.wire === undefined ? {} : { initial: state.wire ? OPTION.yes : OPTION.no }) },
      );
      if (answer.value === OPTION.yes || answer.value === OPTION.no) state.wire = answer.value === OPTION.yes;
      return answered(answer.value);
    }),
    unlessReopen(async () => {
      if (newPackages().length === 0) return 'skip';
      // A wired dependency shows in no generated code, so a minor release cannot break a template (zustand is latest-stable).
      const suggested = state.wire ? CHANNEL.latestStable : CHANNEL.latestMinor;
      const answer = await select(
        words.channel,
        [
          { value: CHANNEL.latestMinor, ...words.channelMinor, recommended: suggested === CHANNEL.latestMinor },
          { value: CHANNEL.latestStable, ...words.channelStable, recommended: suggested === CHANNEL.latestStable },
        ],
        { back: true, initial: state.channel ?? suggested },
      );
      if (answer.value !== BACK && answer.value !== QUIT) state.channel = answer.value;
      return answered(answer.value);
    }),
    unlessReopen(async () => {
      const fresh = newPackages();
      if (fresh.length === 0) return 'skip';
      const used = usedTemplateValues(loadVersions(ctx.root));
      const values: Record<string, string> = {};
      for (const name of fresh) {
        let warning: string[] = [];
        for (;;) {
          const value = await input(words.templateValue(name), {
            initial: state.values[name] ?? templateValueFor(name),
            hint: words.templateValueHint,
            required: true,
            preamble: warning,
          });
          if (value === BACK) return 'back';
          const problem = templateValueProblem(value.trim(), used, Object.values(values));
          if (problem === undefined) {
            values[name] = value.trim();
            break;
          }
          const message =
            problem.kind === 'shape' ? words.templateValueShape(value) : words.templateValueTaken(value, problem.by);
          warning = [`${INDENT}${ui.warn(message)}`];
        }
      }
      state.values = values;
      return 'next';
    }),
    async () => {
      if (state.reopen === undefined) return 'skip';
      const value = await input(text.rejectedBefore.reopenReason, {
        initial: state.reopenReason ?? '',
        hint: text.rejectedBefore.reopenReasonHint,
      });
      if (value !== BACK) state.reopenReason = value;
      return answered(value);
    },
  ]);

  if (result !== 'done') return result;

  const reopened = state.reopen === undefined ? undefined : existing.get(state.reopen);
  if (reopened !== undefined) {
    const changes = transitionChanges(reopened, STATUS.trial, {
      at: today(),
      by: historyAuthor(),
      reason: state.reopenReason ?? '',
      context: { version: versionOf(reopened, loadVersions(ctx.root)) ?? '' },
    });
    return confirmChanges(ctx, text.rejectedBefore.reopenTitle(reopened.label ?? reopened.id), changes, [
      text.rejectedBefore.next,
    ]);
  }

  const id = state.id as string;
  const label = state.label as string;
  const category = categoryOf();
  const packages = (state.pkg ?? '').split(/[\s,]+/).filter(Boolean);
  const isPivot = ctx.categories.find((candidate) => candidate.id === state.category)?.pivot ?? false;
  const values = Object.fromEntries(
    packages.map((name) => [name, listedVersions[name]?.templateValue ?? state.values[name] ?? templateValueFor(name)]),
  );
  const wired = state.wire === true && packages.length > 0;
  const blockName = `package-${state.category !== undefined && id.startsWith(`${state.category}-`) ? id.slice(state.category.length + 1) : id}.json`;

  // Every new module starts as trial: it has not yet been proven by a real create, and a trial
  // module is never recommended. Approving it is a later, separate decision (canon catalog).
  const module: Record<string, unknown> = {
    id,
    kind: isPivot ? MODULE_KIND.foundation : MODULE_KIND.addon,
    status: STATUS.trial,
    history: [{ to: STATUS.trial, at: today(), by: historyAuthor() }],
    ...(state.category === undefined ? {} : { category: state.category }),
    label,
    ...(state.bestFor ? { bestFor: state.bestFor } : {}),
    reason: state.reason,
    provides: state.provides ?? [],
    requires: state.requires,
    conflicts: [],
    ...(packages.length > 0 ? { packages } : {}),
    files: wired ? [{ path: PACKAGE_JSON, mode: MODE.merged, assemble: ASSEMBLE.json, blocks: [blockName] }] : [],
    reviewedAt: today(),
    reviewEvery: REVIEW_EVERY_DEFAULT,
    watch: wired ? [words.wiredWatch] : [],
  };

  const changes: Change[] = [
    ...(state.newCategory === undefined
      ? []
      : [{ kind: 'new-category' as const, entry: categoryEntry(state.newCategory) }]),
    { kind: 'new-module', id, module },
    {
      kind: 'new-file',
      path: `${DIR.modules}/${id}/${FILE.guide}`,
      content: guideFor(label, id, category.title, state.reason as string),
    },
    ...(wired
      ? [
          {
            kind: 'new-file' as const,
            path: `${DIR.modules}/${id}/${DIR.blocks}/${blockName}`,
            content: dependencyBlock(values),
          },
        ]
      : []),
    ...(packages.length > 0
      ? [
          {
            kind: 'add-packages' as const,
            entries: Object.fromEntries(
              packages.map((name) => [
                name,
                {
                  channel: state.channel ?? PACKAGE_CHANNEL,
                  source: PACKAGE_SOURCE,
                  resolved: VERSION_PLACEHOLDER,
                  resolvedAt: today(),
                  templateValue: values[name],
                },
              ]),
            ),
          },
        ]
      : []),
  ];

  const boardArea = messages.menu.scopes[state.area === AREA.api ? AREA.api : AREA.web];
  const next = [
    wired ? words.next.wired(blockName) : words.next.templates,
    ...(packages.length > 0 ? [words.next.placeholderVersion(VERSION_PLACEHOLDER)] : []),
    words.next.test,
    words.next.seeIt(boardArea),
    words.next.trial,
  ];

  return confirmChanges(ctx, words.title, changes, next);
}

async function addSkill(ctx: Ctx): Promise<Result> {
  const { skill: words } = text;
  const state: { id?: string; repo?: string; license?: string; requires: string[] } = { requires: [] };
  const taken = new Set(skillFiles(ctx).map(skillName));

  const result = await wizard([
    async () => {
      const id = await askId(words.name, words.nameHint, state.id ?? '', (candidate) => taken.has(candidate));
      if (id !== BACK) state.id = id;
      return answered(id);
    },
    async () => {
      const value = await input(words.repo, { initial: state.repo ?? '', hint: words.repoHint, required: true });
      if (value !== BACK) state.repo = value;
      return answered(value);
    },
    async () => {
      const value = await input(words.license, { initial: state.license ?? DEFAULT_LICENSE, required: true });
      if (value !== BACK) state.license = value;
      return answered(value);
    },
    async () => {
      const picked = await pickCapabilities(ctx, words.when, {
        initial: state.requires,
        preamble: [ui.dim(`${INDENT}${words.whenHint}`), ui.dim(`${INDENT}${words.whenExample}`)],
      });
      if (picked[0] === BACK) return 'back';
      state.requires = picked;
      return 'next';
    },
  ]);

  if (result !== 'done') return result;

  const id = state.id as string;
  const file = {
    path: `${SKILLS_DIR}/${id}/${SKILL_FILE}`,
    template: `${SKILL_TEMPLATES}/${id}.tpl`,
    mode: MODE.managed,
    ...(state.requires.length > 0 ? { requires: state.requires } : {}),
    source: { repo: state.repo, path: `${SKILL_TEMPLATES}/${id}`, ref: SOURCE_REF_PLACEHOLDER, license: state.license },
  };

  return confirmChanges(
    ctx,
    words.title,
    [
      { kind: 'add-file', moduleId: AGENTS_MODULE, file },
      {
        kind: 'new-file',
        path: `${DIR.modules}/${AGENTS_MODULE}/${DIR.files}/${SKILL_TEMPLATES}/${id}.tpl`,
        content: skillSkeleton(id, state.repo as string),
      },
    ],
    words.next(state.repo as string, AGENTS_MODULE, id),
  );
}

async function addAgentRule(ctx: Ctx): Promise<Result> {
  const { rule: words } = text;
  const state: { scope?: string; requires: string[]; title?: string; id?: string } = { requires: [] };

  const result = await wizard([
    async () => {
      const answer = await select(
        words.scope,
        [
          { value: OPTION.all, ...words.scopeAll, recommended: true },
          { value: OPTION.ui, ...words.scopeUi },
          { value: OPTION.api, ...words.scopeApi },
          { value: OPTION.other, ...words.scopeOther },
        ],
        { back: true, ...(state.scope ? { initial: state.scope } : {}) },
      );
      if (answer.value !== BACK && answer.value !== QUIT) state.scope = answer.value;
      return answered(answer.value);
    },
    async () => {
      if (state.scope !== OPTION.other) return 'skip';
      const picked = await pickCapabilities(ctx, words.scopePick, {
        initial: state.requires,
        preamble: [ui.dim(`${INDENT}${words.scopePickHint}`)],
      });
      if (picked[0] === BACK || picked.length === 0) return 'back';
      state.requires = picked;
      return 'next';
    },
    async () => {
      const value = await input(words.topic, { initial: state.title ?? '', hint: words.topicHint, required: true });
      if (value !== BACK) {
        state.title = value;
        state.id = slug(value);
      }
      return answered(value);
    },
  ]);

  if (result !== 'done') return result;

  const title = state.title as string;
  const id = state.id as string;

  const clash = readBlocks(ctx).find((block) => block.replace(LEADING_NUMBER, '').replace(BLOCK_EXTENSION, '') === id);

  if (clash !== undefined) return notice(words.clashTitle, words.clash(clash, title));

  // A UI-only or API-only rule is a conditional block inside AGENTS.md, not a separate module: the agents module owns the file.
  const requires =
    state.scope === OPTION.ui
      ? [CAPABILITY.ui]
      : state.scope === OPTION.api
        ? [CAPABILITY.api]
        : state.scope === OPTION.other
          ? state.requires
          : [];
  const block = requires.length === 0 ? `${id}.md` : { name: `${id}.md`, requires };

  return confirmChanges(
    ctx,
    words.title,
    [
      {
        kind: 'new-file',
        path: `${DIR.modules}/${AGENTS_MODULE}/${DIR.blocks}/${id}.md`,
        content: words.skeleton(title),
      },
      { kind: 'patch-blocks', moduleId: AGENTS_MODULE, file: FILE.agents, add: block },
    ],
    [
      words.next.write(AGENTS_MODULE, id),
      words.next.order,
      words.next.biome,
      words.next.prompt(title, AGENTS_MODULE, id),
    ],
  );
}

async function retireModule(ctx: Ctx): Promise<Result> {
  const { retireLibrary: words } = text;
  const state: { area?: Area; category?: string; option?: string; reason?: string; replacedBy?: string } = {};

  const categoryOf = (): CategoryWithOptions =>
    ctx.categories.find((candidate) => candidate.id === state.category) as CategoryWithOptions;

  const result = await wizard([
    async () => pickArea(state, text.pickArea),
    async () => pickCategory(ctx, state, text.pickCategory, false),
    async () => pickOption(ctx, state, words.pickOption),
    async () => {
      const category = categoryOf();
      const option = category.options.find((candidate) => candidate.id === state.option) as CanonModule;
      const answer = await select(
        words.impactTitle(option.label ?? option.id),
        [
          { value: OPTION.go, label: words.go, recommended: true },
          { value: OPTION.pick, label: words.pickAnother },
        ],
        {
          back: true,
          preamble: ['', ...impactOf(ctx, option, category).map((line) => `${INDENT}${INDENT}${renderImpact(line)}`)],
        },
      );
      if (answer.value === OPTION.pick) return 'back';
      return answered(answer.value);
    },
    async () => {
      const value = await input(words.reason, { initial: state.reason ?? '', hint: words.reasonHint, required: true });
      if (value !== BACK) state.reason = value;
      return answered(value);
    },
    async () => {
      const others = categoryOf().options.filter((option) => option.id !== state.option);
      if (others.length === 0) return 'skip';
      const answer = await select(
        words.replacedBy,
        [
          ...others.map((option) => ({ value: option.id, label: option.label ?? option.id })),
          { value: OPTION.none, label: text.none },
        ],
        { back: true },
      );
      if (answer.value !== BACK && answer.value !== QUIT) state.replacedBy = answer.value;
      return answered(answer.value);
    },
  ]);

  if (result !== 'done') return result;

  const option = categoryOf().options.find((candidate) => candidate.id === state.option) as CanonModule;
  const replacedBy = state.replacedBy !== undefined && state.replacedBy !== OPTION.none ? state.replacedBy : undefined;
  // Retiring is rejecting it (docs/status.md, 2026-09-22): no separate `retired` field on a
  // module any more, only a transition appended to `history`. The replacement, if any, goes
  // into the reason's own text — there is no structured `replacedBy` on a transition.
  const reason = replacedBy === undefined ? (state.reason as string) : `${state.reason} (replaced by ${replacedBy})`;

  const changes: Change[] = [
    {
      kind: 'patch-module',
      id: option.id,
      set: {
        status: STATUS.rejected,
        history: [...option.history, { to: STATUS.rejected, at: today(), by: historyAuthor(), reason }],
      },
    },
    // The replacement inherits the recommended slot, with the same condition if it was conditional.
    ...(replacedBy !== undefined && option.recommended !== undefined
      ? [{ kind: 'patch-module' as const, id: replacedBy, set: { recommended: option.recommended } }]
      : []),
  ];

  return confirmChanges(ctx, words.title(option.label ?? option.id), changes, [
    words.next.menu,
    ...recipesUsing(ctx, option.id).map((recipe) => words.next.recipe(recipe.id, option.id)),
    words.next.versions,
    words.next.test,
  ]);
}

async function retireSkill(ctx: Ctx): Promise<Result> {
  const { retireSkill: words } = text;
  const skills = skillFiles(ctx);
  if (skills.length === 0) return notice(words.noneTitle, [words.none]);

  const answer = await select(
    words.pick,
    skills.map((file, index) => ({
      value: String(index),
      label: skillName(file),
      hint: [...(file.requires ?? []), ...(file.requiresAny ?? [])].join(' + ') || text.alwaysArrives,
    })),
    { back: true },
  );
  if (answer.value === BACK) return 'back';
  if (answer.value === QUIT) return 'quit';

  const file = skills[Number(answer.value)] as ModuleFile;
  const conditions = { requires: file.requires, requiresAny: file.requiresAny, unless: file.unless };

  return confirmChanges(
    ctx,
    words.title(skillName(file)),
    [{ kind: 'remove-file', moduleId: AGENTS_MODULE, path: file.path, conditions }],
    words.next(AGENTS_MODULE, file.template ?? ''),
  );
}

async function retireCategory(ctx: Ctx): Promise<Result> {
  const { retireCategory: words, impact: impactWords } = text;
  const state: { area?: Area; category?: string; reason?: string } = {};

  const categoryOf = (): CategoryWithOptions =>
    ctx.categories.find((candidate) => candidate.id === state.category) as CategoryWithOptions;

  const result = await wizard([
    async () => pickArea(state, text.pickArea),
    async () => pickCategory(ctx, state, words.pick, false),
    async () => {
      const category = categoryOf();
      const impact: ImpactLine[] = [
        {
          level: 'warn',
          text: impactWords.retiresOptions(
            category.options.length,
            category.options.map((option) => option.label ?? option.id),
          ),
          orphan: false,
        },
        ...category.options.flatMap((option) => impactOf(ctx, option, category).filter((line) => line.orphan)),
        { level: 'info', text: impactWords.projectsUntouchedShort, orphan: false },
      ];
      const answer = await select(
        words.impactTitle(category.title),
        [
          { value: OPTION.go, label: words.go, recommended: true },
          { value: OPTION.pick, label: text.retireLibrary.pickAnother },
        ],
        { back: true, preamble: ['', ...impact.map((line) => `${INDENT}${INDENT}${renderImpact(line)}`)] },
      );
      if (answer.value === OPTION.pick) return 'back';
      return answered(answer.value);
    },
    async () => {
      const value = await input(text.retireLibrary.reason, {
        initial: state.reason ?? '',
        hint: words.reasonHint,
        required: true,
      });
      if (value !== BACK) state.reason = value;
      return answered(value);
    },
  ]);
  if (result !== 'done') return result;

  const category = categoryOf();
  // The category keeps the simple retired fact; each option gets its own rejected transition,
  // appended to its own history (they may already differ from each other).
  const retired = { at: today(), reason: state.reason };
  const by = historyAuthor();
  const recipes = [...new Set(category.options.flatMap((option) => recipesUsing(ctx, option.id).map((r) => r.id)))];

  return confirmChanges(
    ctx,
    words.title(category.title),
    [
      { kind: 'patch-category', id: category.id, set: { retired } },
      ...category.options.map((option) => ({
        kind: 'patch-module' as const,
        id: option.id,
        set: {
          status: STATUS.rejected,
          history: [...option.history, { to: STATUS.rejected, at: today(), by, reason: state.reason }],
        },
      })),
    ],
    [words.next.menu, ...recipes.map((id) => words.next.recipe(id)), words.next.test],
  );
}

async function retireAgentRule(ctx: Ctx): Promise<Result> {
  const { retireRule: words } = text;
  const answer = await select(
    words.pick,
    readBlocks(ctx).map((block) => {
      const path = join(ctx.root, DIR.modules, AGENTS_MODULE, DIR.blocks, block);
      return {
        value: block,
        label: block,
        hint: existsSync(path)
          ? (readFileSync(path, ENCODING)
              .split('\n')
              .find((line) => line.startsWith(HEADING))
              ?.replace(/^#+\s*/, '') ?? '')
          : text.fileMissing,
      };
    }),
    { back: true },
  );
  if (answer.value === BACK) return 'back';
  if (answer.value === QUIT) return 'quit';

  return confirmChanges(
    ctx,
    words.title(answer.value),
    [{ kind: 'patch-blocks', moduleId: AGENTS_MODULE, file: FILE.agents, remove: answer.value }],
    words.next,
  );
}

async function changeRecommended(ctx: Ctx): Promise<Result> {
  const { recommended: words } = text;
  const state: { area?: Area; category?: string; option?: string } = {};
  const result = await wizard([
    async () => pickArea(state, text.pickArea),
    async () => pickCategory(ctx, state, words.pickCategory, false),
    async () => pickOption(ctx, state, words.pickOption),
  ]);
  if (result !== 'done') return result;

  const category = ctx.categories.find((candidate) => candidate.id === state.category) as CategoryWithOptions;
  const chosen = category.options.find((option) => option.id === state.option) as CanonModule;
  const previous = category.options.filter((option) => option.recommended === true && option.id !== chosen.id);

  if (chosen.recommended === true && previous.length === 0) {
    return notice(words.alreadyTitle, [words.already(chosen.label ?? chosen.id, category.title)]);
  }

  return confirmChanges(
    ctx,
    words.title,
    [
      { kind: 'patch-module', id: chosen.id, set: { recommended: true, reviewedAt: today() } },
      ...previous.map((option) => ({ kind: 'patch-module' as const, id: option.id, unset: ['recommended'] })),
    ],
    words.next,
  );
}

// Any module can change status, including automatic, machine and already-rejected ones:
// they have no category, so the category-based flows above never reach them.
async function changeStatus(ctx: Ctx): Promise<Result> {
  const { status: words } = text;
  const modules = [...loadModules(ctx.root).values()].sort((a, b) => a.id.localeCompare(b.id));
  const state: { id?: string; to?: keyof typeof STATUS; reason?: string; stack?: string; project?: string } = {};
  const moduleOf = (): CanonModule => modules.find((candidate) => candidate.id === state.id) as CanonModule;
  const nameOf = (module: CanonModule): string => module.label ?? module.id;

  // Computed the first time evidence is asked for, once: reading every module is the cost.
  let changed: Set<string> | undefined;
  const changedSince = (caseId: string): boolean => {
    changed ??= new Set(changedCases(ctx.root, selectCases(ctx.root, undefined)).map((entry) => entry.id));
    return changed.has(caseId);
  };
  const evidenceOf = (module: CanonModule): EvidenceReport =>
    evidenceFor(module, loadResults(ctx.root), loadVersions(ctx.root), changedSince);
  const refusal = (module: CanonModule): string => {
    const report = evidenceOf(module);
    return words.approveRefused(module.id, report.failed, report.stale);
  };
  // Approving without evidence is not offered at all: the only way forward is to pick something else.
  const blocked = (module: CanonModule, to: keyof typeof STATUS): boolean =>
    to === STATUS.approved && evidenceOf(module).valid.length === 0;

  const impactLines = (module: CanonModule, to: keyof typeof STATUS): ImpactLine[] => {
    const { impact } = text;
    const lines: ImpactLine[] = [];

    if (to === STATUS.rejected) {
      const category = ctx.categories.find((candidate) => candidate.options.some((option) => option.id === module.id));
      if (category !== undefined) {
        lines.push(...impactOf(ctx, module, category));
      } else {
        const recipes = recipesUsing(ctx, module.id);
        lines.push(
          recipes.length === 0
            ? { level: 'info', text: impact.noRecipe, orphan: false }
            : { level: 'warn', text: impact.usedByRecipes(recipes.map((recipe) => recipe.name)), orphan: false },
          { level: 'info', text: impact.projectsUntouched, orphan: false },
        );
      }
      if (module.auto === true) lines.push({ level: 'warn', text: words.autoRejected, orphan: false });
      if (module.kind === MODULE_KIND.machine)
        lines.push({ level: 'info', text: words.machineRejected, orphan: false });
    }
    if (to === STATUS.approved) {
      const [first] = evidenceOf(module).valid;
      lines.push(
        first === undefined
          ? { level: 'warn', text: refusal(module), orphan: false }
          : { level: 'ok', text: words.approveEvidence(evidenceLabel(first), first.at, first.dirty), orphan: false },
      );
    }
    if (to !== STATUS.approved && module.recommended !== undefined) {
      lines.push({ level: 'warn', text: words.recommendedCleared, orphan: false });
    }
    return lines;
  };

  const result = await wizard([
    async () => {
      const answer = await select(
        words.pickModule,
        modules.map((module) => ({
          value: module.id,
          label: nameOf(module),
          hint: words.moduleHint(module.status, module.kind, module.auto === true),
        })),
        { back: true, ...(state.id === undefined ? {} : { initial: state.id }) },
      );
      if (answer.value !== BACK && answer.value !== QUIT) state.id = answer.value;
      return answered(answer.value);
    },
    async () => {
      const module = moduleOf();
      const answer = await select(
        words.pickStatus(nameOf(module), module.status),
        Object.values(STATUS)
          .filter((status) => status !== module.status)
          .map((status) => ({ value: status, label: status, hint: words.meaning[status] })),
        { back: true, ...(state.to === undefined ? {} : { initial: state.to }) },
      );
      if (answer.value !== BACK && answer.value !== QUIT) state.to = answer.value as keyof typeof STATUS;
      return answered(answer.value);
    },
    async () => {
      const module = moduleOf();
      const lines = impactLines(module, state.to as keyof typeof STATUS);
      const answer = await select(
        words.impactTitle(nameOf(module), state.to as string),
        [
          ...(blocked(module, state.to as keyof typeof STATUS)
            ? []
            : [{ value: OPTION.go, label: words.go, recommended: true }]),
          { value: OPTION.pick, label: words.pickAnother },
          // Without a second option the question would resolve itself and the refusal would never be read.
          ...(blocked(module, state.to as keyof typeof STATUS) ? [{ value: OPTION.quit, label: words.leave }] : []),
        ],
        { back: true, preamble: ['', ...lines.map((line) => `${INDENT}${INDENT}${renderImpact(line)}`)] },
      );
      if (answer.value === OPTION.pick) return 'back';
      if (answer.value === OPTION.quit) return 'quit';
      return answered(answer.value);
    },
    async () => {
      const rejecting = state.to === STATUS.rejected;
      const value = await input(words.reason, {
        initial: state.reason ?? '',
        hint: rejecting ? words.reasonRequired : words.reasonOptional,
        required: rejecting,
      });
      if (value !== BACK) state.reason = value;
      return answered(value);
    },
    async () => {
      const value = await input(words.stack, { initial: state.stack ?? '', hint: words.stackHint });
      if (value !== BACK) state.stack = value;
      return answered(value);
    },
    async () => {
      const answer = await select(
        words.project,
        [
          { value: 'sandbox', label: words.projectSandbox },
          { value: 'real', label: words.projectReal },
          { value: OPTION.none, label: words.projectNone },
        ],
        { back: true },
      );
      state.project =
        answer.value === OPTION.none || answer.value === BACK || answer.value === QUIT ? '' : answer.value;
      return answered(answer.value);
    },
  ]);

  if (result !== 'done') return result;

  const module = moduleOf();
  const to = state.to as keyof typeof STATUS;
  const [proof] = to === STATUS.approved ? evidenceOf(module).valid : [];
  const changes = transitionChanges(module, to, {
    at: today(),
    by: historyAuthor(),
    reason: state.reason ?? '',
    context: {
      version: versionOf(module, loadVersions(ctx.root)) ?? '',
      stack: state.stack ?? '',
      project: state.project ?? '',
      evidence: proof === undefined ? '' : evidenceLabel(proof),
    },
  });
  return confirmChanges(ctx, words.title(nameOf(module), to), changes, [words.next]);
}

async function showGuide(ctx: Ctx, title: string, guidePath: string, extra: string[] = []): Promise<Result> {
  const path = join(ctx.root, guidePath);
  const content = existsSync(path) ? readFileSync(path, ENCODING) : text.guide.missing(guidePath);

  const lines = content.split('\n').map((line) => {
    if (line.startsWith(HEADING)) return `${INDENT}${ui.accent(line.replace(/^#+\s*/, ''))}`;
    if (line.startsWith(FENCE)) return '';
    return `${INDENT}${INDENT}${line}`;
  });

  const answer = await select(
    title,
    [
      { value: OPTION.print, ...text.guide.print, recommended: true },
      { value: OPTION.back, label: text.backToStart },
    ],
    { back: true, preamble: ['', ui.dim(`${INDENT}${guidePath}`), ...lines, ...extra] },
  );

  if (answer.value === BACK || answer.value === OPTION.back) return 'back';
  if (answer.value === QUIT) return 'quit';

  ctx.printed.push('', `${INDENT}${ui.bold(title)}${INDENT}${ui.dim(guidePath)}`, ...lines, ...extra);
  return 'quit';
}

// AGENTS.md has an entry per topology; a rule belongs to the file, so the lists are joined.
function readBlocks(ctx: Ctx): string[] {
  const workflow = loadModules(ctx.root).get(AGENTS_MODULE);
  const entries = (workflow?.files ?? []).filter((file) => file.path === FILE.agents);
  return [...new Set(entries.flatMap((file) => file.blocks?.map((block) => block.name) ?? []))];
}

async function modifyVersion(ctx: Ctx): Promise<Result> {
  const { version: words } = text;
  const versions = JSON.parse(readFileSync(join(ctx.root, FILE.versions), ENCODING)) as {
    packages: Record<string, { channel: string; resolved: string }>;
    holds?: Record<string, { until: string; reason: string }>;
  };
  const answer = await select(
    words.pick,
    Object.entries(versions.packages).map(([name, entry]) => ({
      value: name,
      label: name,
      hint: words.hint(entry.resolved, entry.channel, versions.holds?.[name]?.until),
    })),
    { back: true },
  );
  if (answer.value === BACK) return 'back';
  if (answer.value === QUIT) return 'quit';

  return showGuide(ctx, words.title(answer.value), VERSIONS_GUIDE, [
    '',
    `${INDENT}${ui.accent(words.forThisPackage)}`,
    `${INDENT}${INDENT}${words.hold(answer.value)}`,
    `${INDENT}${INDENT}${words.refresh}${INDENT}${ui.dim(words.refreshNote)}`,
  ]);
}

async function modifyAgentRule(ctx: Ctx): Promise<Result> {
  const { modifyRule: words } = text;
  const answer = await select(
    words.pick,
    readBlocks(ctx).map((block) => ({ value: block, label: block })),
    { back: true },
  );
  if (answer.value === BACK) return 'back';
  if (answer.value === QUIT) return 'quit';

  return showGuide(ctx, words.title(answer.value), `${DIR.modules}/${AGENTS_MODULE}/${FILE.guide}`, [
    '',
    `${INDENT}${ui.accent(words.file)}`,
    `${INDENT}${INDENT}${DIR.modules}/${AGENTS_MODULE}/${DIR.blocks}/${answer.value}`,
    '',
    `${INDENT}${ui.accent(words.promptTitle)}`,
    `${INDENT}${INDENT}${words.prompt(AGENTS_MODULE, answer.value)}`,
  ]);
}

async function modifyTemplate(ctx: Ctx): Promise<Result> {
  const { modifyTemplate: words } = text;
  const modules = [...loadModules(ctx.root).values()];
  const moduleAnswer = await select(
    words.pickModule,
    modules.map((module) => ({ value: module.id, label: module.id, hint: module.reason })),
    { back: true },
  );
  if (moduleAnswer.value === BACK) return 'back';
  if (moduleAnswer.value === QUIT) return 'quit';

  const module = modules.find((candidate) => candidate.id === moduleAnswer.value);
  const templates = (module?.files ?? []).filter((file) => file.template !== undefined);
  const extra = [
    '',
    `${INDENT}${ui.accent(words.templatesOf)}`,
    ...templates.map(
      (file) =>
        `${INDENT}${INDENT}${DIR.modules}/${module?.id}/${DIR.files}/${file.template}${INDENT}${ui.dim(`→ ${file.path} ${SYMBOL.bullet} ${file.mode}`)}`,
    ),
  ];

  return showGuide(ctx, words.title(moduleAnswer.value), `${DIR.modules}/${moduleAnswer.value}/${FILE.guide}`, extra);
}

const MANIFEST_FIELD = {
  provides: 'provides',
  requires: 'requires',
  requiresAny: 'requiresAny',
  conflicts: 'conflicts',
  packages: 'packages',
  watch: 'watch',
  auto: 'auto',
  exclusive: 'exclusive',
  order: 'order',
  brief: 'brief',
} as const;

type ManifestField = (typeof MANIFEST_FIELD)[keyof typeof MANIFEST_FIELD];

const CAPABILITY_FIELDS: ManifestField[] = [
  MANIFEST_FIELD.provides,
  MANIFEST_FIELD.requires,
  MANIFEST_FIELD.requiresAny,
  MANIFEST_FIELD.conflicts,
];

// Fields a form cannot fill well: the flags of a CLI are found by running it, so the command writes a prompt instead.
const BRIEF_FIELDS = ['commands', 'scaffold', 'scaffoldArgs', 'remove', 'proof'] as const;

// Fields that must exist even when empty; the others are removed when they become empty.
const REQUIRED_LISTS: string[] = [
  MANIFEST_FIELD.provides,
  MANIFEST_FIELD.requires,
  MANIFEST_FIELD.conflicts,
  MANIFEST_FIELD.watch,
];

const HINT_WIDTH = 60;

const readManifest = (ctx: Ctx, id: string): Record<string, unknown> =>
  JSON.parse(readFileSync(join(ctx.root, DIR.modules, id, FILE.module), ENCODING)) as Record<string, unknown>;

const shortValue = (value: unknown): string => {
  const { manifest: words } = text;
  if (value === undefined) return words.absent;
  if (Array.isArray(value) && value.length === 0) return words.empty;
  const shown = Array.isArray(value) ? value.join(', ') : String(value);
  return shown.length > HINT_WIDTH ? `${shown.slice(0, HINT_WIDTH)}${SYMBOL.ellipsis}` : shown;
};

const sameList = (a: string[], b: string[]): boolean => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());

async function pickModule(ctx: Ctx, question: string): Promise<CanonModule | Result> {
  const modules = [...loadModules(ctx.root).values()].sort((a, b) => a.id.localeCompare(b.id));
  const answer = await select(
    question,
    modules.map((module) => ({ value: module.id, label: module.id, hint: module.label ?? '' })),
    { back: true },
  );
  if (answer.value === BACK) return 'back';
  if (answer.value === QUIT) return 'quit';
  return modules.find((module) => module.id === answer.value) as CanonModule;
}

function listPatch(field: string, value: string[]): Pick<Extract<Change, { kind: 'patch-module' }>, 'set' | 'unset'> {
  return value.length === 0 && !REQUIRED_LISTS.includes(field) ? { unset: [field] } : { set: { [field]: value } };
}

async function editCapabilityField(ctx: Ctx, module: CanonModule, field: ManifestField): Promise<Result> {
  const { manifest: words } = text;
  const raw = readManifest(ctx, module.id);
  const current = (raw[field] ?? []) as string[];

  const picked = await pickCapabilities(ctx, words.pick(field), { initial: current });
  if (picked[0] === BACK) return 'back';
  if (sameList(picked, current)) return notice(words.unchangedTitle, [words.unchanged]);

  const changes: Change[] = [{ kind: 'patch-module', id: module.id, ...listPatch(field, picked) }];
  const next: string[] = [];

  if (field === MANIFEST_FIELD.conflicts) {
    const added = picked.filter((capability) => !current.includes(capability));
    if (current.some((capability) => !picked.includes(capability))) next.push(words.next.removedConflict);

    const own = ownCapability(module);
    const others = [...loadModules(ctx.root).values()].filter(
      (other) =>
        other.id !== module.id &&
        added.some((capability) => other.provides.includes(capability)) &&
        (own === undefined || !other.conflicts.includes(own)),
    );

    if (others.length > 0 && own === undefined) next.push(words.next.noOwnCapability(module.id));
    if (others.length > 0 && own !== undefined) {
      const sides = await multiSelect(
        words.otherSide,
        others.map((other) => ({ value: other.id, label: words.otherSideChoice(other.id, own) })),
        { initial: others.map((other) => other.id), back: true, preamble: [ui.dim(`${INDENT}${words.otherSideHint}`)] },
      );
      if (sides[0] === BACK) return 'back';
      for (const other of others.filter((candidate) => sides.includes(candidate.id))) {
        changes.push({ kind: 'patch-module', id: other.id, set: { conflicts: [...other.conflicts, own] } });
      }
    }
  }

  return confirmChanges(ctx, words.title(module.id, field), changes, [
    ...next,
    words.next.test,
    words.next.matrix(module.id),
  ]);
}

// The packages a module installs: see `packageChanges` for what a name with no versions.json entry gets.
async function editPackages(ctx: Ctx, module: CanonModule): Promise<Result> {
  const { manifest: words, library } = text;
  const current = module.packages ?? [];
  const value = await input(words.packagesQuestion, { initial: current.join(', '), hint: words.packagesHint });
  if (value === BACK) return 'back';
  const names = [...new Set(value.split(/[\s,]+/).filter(Boolean))];
  if (sameList(names, current)) return notice(words.unchangedTitle, [words.unchanged]);

  const manifest = loadVersions(ctx.root);
  let channel: string = CHANNEL.latestMinor;
  if (packageChanges(module, names, manifest, channel).fresh.length > 0) {
    const answer = await select(
      words.packagesChannel,
      [
        { value: CHANNEL.latestMinor, ...library.channelMinor, recommended: true },
        { value: CHANNEL.latestStable, ...library.channelStable },
      ],
      { back: true },
    );
    if (answer.value === BACK) return 'back';
    if (answer.value === QUIT) return 'quit';
    channel = answer.value;
  }

  const { changes, fresh, removed } = packageChanges(module, names, manifest, channel);
  return confirmChanges(ctx, words.title(module.id, MANIFEST_FIELD.packages), changes, [
    ...(fresh.length > 0 ? [words.packagesResolve(fresh), library.next.placeholderVersion(VERSION_PLACEHOLDER)] : []),
    ...(removed.length > 0 ? [words.packagesRemoved(removed)] : []),
    words.next.test,
    words.next.matrix(module.id),
  ]);
}

async function editWatch(ctx: Ctx, module: CanonModule): Promise<Result> {
  const { manifest: words } = text;
  const answer = await select(
    words.watchAction,
    [
      { value: OPTION.watchAdd, label: words.watchAdd, recommended: true },
      ...module.watch.map((line, index) => ({ value: String(index), label: words.watchRemove(shortValue(line)) })),
    ],
    { back: true },
  );
  if (answer.value === BACK) return 'back';
  if (answer.value === QUIT) return 'quit';

  let watch: string[];
  if (answer.value === OPTION.watchAdd) {
    const line = await input(words.watchLine, { hint: words.watchLineHint, required: true });
    if (line === BACK) return 'back';
    watch = [...module.watch, line];
  } else {
    watch = module.watch.filter((_, index) => String(index) !== answer.value);
  }

  return confirmChanges(
    ctx,
    words.title(module.id, MANIFEST_FIELD.watch),
    [{ kind: 'patch-module', id: module.id, set: { watch } }],
    [],
  );
}

async function editScalar(ctx: Ctx, module: CanonModule, field: ManifestField): Promise<Result> {
  const { manifest: words } = text;
  const raw = readManifest(ctx, module.id);
  let patch: { set?: Record<string, unknown>; unset?: string[] };

  if (field === MANIFEST_FIELD.auto) {
    const answer = await select(
      words.auto,
      [
        { value: OPTION.yes, label: words.yes },
        { value: OPTION.no, label: words.no },
      ],
      { back: true, initial: raw.auto === true ? OPTION.yes : OPTION.no },
    );
    if (answer.value === BACK) return 'back';
    if (answer.value === QUIT) return 'quit';
    patch = answer.value === OPTION.yes ? { set: { auto: true } } : { unset: [field] };
  } else {
    const isOrder = field === MANIFEST_FIELD.order;
    const value = await input(isOrder ? words.order : words.exclusive, {
      initial: raw[field] === undefined ? '' : String(raw[field]),
      hint: isOrder ? words.orderHint : words.exclusiveHint,
    });
    if (value === BACK) return 'back';
    const trimmed = value.trim();
    if (trimmed === '') patch = { unset: [field] };
    else if (!isOrder) patch = { set: { [field]: trimmed } };
    else if (/^\d+$/.test(trimmed)) patch = { set: { [field]: Number(trimmed) } };
    else return notice(words.notNumberTitle, [words.notNumber(trimmed)]);
  }

  const unchanged =
    (patch.unset !== undefined && raw[field] === undefined) ||
    (patch.set !== undefined && JSON.stringify(patch.set[field]) === JSON.stringify(raw[field]));
  if (unchanged) return notice(words.unchangedTitle, [words.unchanged]);

  return confirmChanges(
    ctx,
    words.title(module.id, field),
    [{ kind: 'patch-module', id: module.id, ...patch }],
    [words.next.test],
  );
}

async function writeBrief(ctx: Ctx, module: CanonModule): Promise<Result> {
  const { manifest: words } = text;
  const raw = readManifest(ctx, module.id);
  const answer = await select(
    words.briefField,
    BRIEF_FIELDS.map((field) => ({
      value: field,
      label: field,
      hint: shortValue(raw[field] === undefined ? undefined : JSON.stringify(raw[field])),
    })),
    { back: true },
  );
  if (answer.value === BACK) return 'back';
  if (answer.value === QUIT) return 'quit';

  const wish = await input(words.briefWish, { hint: words.briefWishHint, required: true });
  if (wish === BACK) return 'back';

  const lines = words.brief(module.id, answer.value, wish);
  const title = words.briefTitle(module.id, answer.value);
  ctx.printed.push('', `${INDENT}${ui.bold(title)}`, ...lines.map((line) => `${INDENT}${INDENT}${line}`));
  return notice(title, lines);
}

async function modifyManifest(ctx: Ctx): Promise<Result> {
  const { manifest: words } = text;
  const module = await pickModule(ctx, words.pickModule);
  if (typeof module === 'string') return module;

  const raw = readManifest(ctx, module.id);
  const answer = await select(
    words.pickField,
    Object.values(MANIFEST_FIELD).map((field) => ({
      value: field,
      label: field,
      hint:
        field === MANIFEST_FIELD.brief
          ? words.fields.brief
          : `${words.fields[field]} ${SYMBOL.bullet} ${shortValue(raw[field])}`,
    })),
    { back: true },
  );
  if (answer.value === BACK) return 'back';
  if (answer.value === QUIT) return 'quit';

  const field = answer.value as ManifestField;
  if (CAPABILITY_FIELDS.includes(field)) return editCapabilityField(ctx, module, field);
  if (field === MANIFEST_FIELD.packages) return editPackages(ctx, module);
  if (field === MANIFEST_FIELD.watch) return editWatch(ctx, module);
  if (field === MANIFEST_FIELD.brief) return writeBrief(ctx, module);
  return editScalar(ctx, module, field);
}

async function openModule(ctx: Ctx): Promise<Result> {
  const { open: words } = text;
  const module = await pickModule(ctx, words.pickModule);
  if (typeof module === 'string') return module;

  const candidates = conditionCapabilities(module);
  const bare = unconditionedTargets(module);
  if (candidates.length === 0 && bare.items.length === 0) {
    return notice(words.noConditions, words.noConditionsBody(module.id));
  }

  const state: { from?: string; to?: string; shared?: string[]; marked?: string[] } = {};
  const items = (): OpenItem[] => openTargets(module, state.from as string);
  const widenable = (): OpenItem[] =>
    items().filter(
      (item) => typeof widenConditions(item.conditions, state.from as string, state.to as string) !== 'string',
    );

  const result = await wizard([
    async () => {
      // A module written for one capability names none in its conditions: the capability is typed, not chosen.
      if (candidates.length === 0) {
        const typed = await pickCapability(ctx, words.typeBeside, []);
        if (typed !== BACK && typed !== QUIT) state.from = typed;
        return answered(typed);
      }
      const answer = await select(
        words.beside,
        candidates.map((capability) => ({ value: capability, label: capability })),
        {
          back: true,
          preamble: [ui.dim(`${INDENT}${words.besideHint}`)],
          ...(state.from ? { initial: state.from } : {}),
        },
      );
      if (answer.value !== BACK && answer.value !== QUIT) state.from = answer.value;
      return answered(answer.value);
    },
    async () => {
      const value = await pickCapability(ctx, words.target(state.from as string), [state.from as string]);
      if (value !== BACK && value !== QUIT) state.to = value;
      return answered(value);
    },
    async () => {
      if (bare.items.length === 0) {
        state.marked = [];
        return 'skip';
      }
      const picked = await multiSelect(
        words.mark(state.from as string),
        bare.items.map((item) => ({ value: item.label, label: item.label })),
        { initial: state.marked ?? [], back: true, preamble: [ui.dim(`${INDENT}${words.markHint}`)] },
      );
      if (picked[0] === BACK) return 'back';
      state.marked = picked;
      return 'next';
    },
    async () => {
      const options = widenable();
      if (options.length === 0) {
        state.shared = [];
        return 'skip';
      }
      const picked = await multiSelect(
        words.shared(state.to as string),
        options.map((item) => ({ value: item.label, label: item.label })),
        {
          initial: state.shared ?? options.map((item) => item.label),
          back: true,
          preamble: [ui.dim(`${INDENT}${words.sharedHint}`)],
        },
      );
      if (picked[0] === BACK) return 'back';
      state.shared = picked;
      return 'next';
    },
  ]);
  if (result !== 'done') return result;

  const from = state.from as string;
  const to = state.to as string;
  const all = items();
  const shared = widenable().filter((item) => (state.shared ?? []).includes(item.label));
  const marked = bare.items.filter((item) => (state.marked ?? []).includes(item.label));
  const changes = openChanges(module, from, to, shared, marked);
  if (changes.length === 0) return notice(words.nothingTitle, words.nothing(module.id, to));

  const blocked = all.filter((item) => widenConditions(item.conditions, from, to) === 'blocked');
  const twins = widenable().filter((item) => !(state.shared ?? []).includes(item.label));
  const moduleBlocked =
    widenConditions({ requires: module.requires, requiresAny: module.requiresAny }, from, to) === 'blocked';

  return confirmChanges(ctx, words.title(module.id, to), changes, [
    ...bare.ambiguous.map((path) => words.next.ambiguous(path)),
    ...twins.map((item) => words.next.twin(item.label, to)),
    ...blocked.map((item) => words.next.blocked(item.label)),
    ...(moduleBlocked ? [words.next.moduleBlocked(module.id)] : []),
    ...(module.variants === undefined ? [] : [words.next.variants(to)]),
    words.next.versions,
    text.manifest.next.test,
    text.manifest.next.matrix(module.id),
  ]);
}

type FileState = {
  path?: string;
  part?: Part;
  slots: string[];
  mode?: FileMode;
  requires: string[];
  requiresAny: string[];
  unless: string[];
  root?: boolean;
  name?: string;
};

const PARTS: Part[] = Object.values(PART);
const BLOCK_PARTS: Part[] = PARTS.filter((part) => part !== PART.template);
const MODES: FileMode[] = [MODE.seeded, MODE.merged, MODE.managed];

const isInside = (path: string): boolean =>
  path !== '' && !path.startsWith('/') && !path.split('/').includes('..') && !path.includes('\\');

const defaultMode = (part: Part): FileMode =>
  part === PART.template ? MODE.seeded : part === PART.markdown ? MODE.managed : MODE.merged;

// What already lives on disk or in the manifest, so a new part never overwrites or shadows one.
function takenParts(ctx: Ctx, module: CanonModule): string[] {
  const listed = (dir: string): string[] => {
    const full = join(ctx.root, DIR.modules, module.id, dir);
    return existsSync(full) ? readdirSync(full) : [];
  };
  return [
    ...listed(DIR.files),
    ...listed(DIR.blocks),
    ...module.files.flatMap((file) => [
      ...(file.template ? [file.template] : []),
      ...(file.blocks ?? []).map((b) => b.name),
    ]),
  ];
}

const conditionsOfState = (state: FileState): Record<string, string[]> => ({
  ...(state.requires.length > 0 ? { requires: state.requires } : {}),
  ...(state.requiresAny.length > 0 ? { requiresAny: state.requiresAny } : {}),
  ...(state.unless.length > 0 ? { unless: state.unless } : {}),
});

async function addFile(ctx: Ctx): Promise<Result> {
  const { fileEntry: words } = text;
  const module = await pickModule(ctx, words.pickModule);
  if (typeof module === 'string') return module;

  const modules = loadModules(ctx.root);
  const state: FileState = { slots: [], requires: [], requiresAny: [], unless: [] };
  const others = (): { module: string; file: ModuleFile }[] =>
    [...modules.values()].flatMap((other) =>
      other.id === module.id
        ? []
        : other.files.filter((file) => file.path === state.path).map((file) => ({ module: other.id, file })),
    );
  const skeletons = (): { file: ModuleFile; slots: string[] }[] =>
    others()
      .filter(({ file }) => file.template !== undefined)
      .map(({ module: owner, file }) => {
        const path = join(ctx.root, DIR.modules, owner, DIR.files, file.template as string);
        return { file, slots: existsSync(path) ? slotNames(readFileSync(path, ENCODING), file.path) : [] };
      })
      .filter(({ slots }) => slots.length > 0);
  const sharedBlocks = (): ModuleFile | undefined =>
    others().find(({ file }) => file.blocks !== undefined && file.assemble !== ASSEMBLE.slots)?.file;
  const conditionStep =
    (field: 'requires' | 'requiresAny' | 'unless', question: string): Step =>
    async () => {
      const picked = await pickCapabilities(ctx, question, {
        initial: state[field],
        preamble: [ui.dim(`${INDENT}${words.conditionsHint}`)],
      });
      if (picked[0] === BACK) return 'back';
      state[field] = picked;
      return 'next';
    };

  const result = await wizard([
    async () => {
      let warning: string[] = [];
      for (;;) {
        const value = await input(words.path, {
          initial: state.path ?? '',
          hint: words.pathHint,
          required: true,
          preamble: warning,
        });
        if (value === BACK) return 'back';
        const path = value.trim();
        if (isInside(path)) {
          state.path = path;
          return 'next';
        }
        warning = [`${INDENT}${ui.warn(words.badPath(path))}`];
      }
    },
    async () => {
      const shared = sharedBlocks();
      const suggested: Part =
        state.part ??
        (skeletons().length > 0
          ? PART.slots
          : shared !== undefined
            ? ((shared.assemble ?? ASSEMBLE.markdown) as Part)
            : (state.path ?? '').endsWith('.json')
              ? PART.json
              : (state.path ?? '').endsWith('.md')
                ? PART.markdown
                : PART.template);
      const owners = others().map(({ module: owner }) => owner);
      const answer = await select(
        words.part,
        PARTS.map((part) => ({ value: part, ...words.parts[part], recommended: part === suggested })),
        {
          back: true,
          initial: suggested,
          ...(owners.length > 0 ? { preamble: [ui.dim(`${INDENT}${words.others([...new Set(owners)])}`)] } : {}),
        },
      );
      if (answer.value !== BACK && answer.value !== QUIT) state.part = answer.value as Part;
      return answered(answer.value);
    },
    async () => {
      if (state.part !== PART.slots) return 'skip';
      const available = [...new Set(skeletons().flatMap(({ slots }) => slots))];
      if (available.length === 0) {
        const outcome = await notice(words.noSkeleton, words.noSkeletonBody(state.path as string));
        return outcome === 'quit' ? 'quit' : 'back';
      }
      const picked = await multiSelect(
        words.slots,
        available.map((slot) => ({ value: slot, label: slot })),
        { initial: state.slots, back: true, preamble: [ui.dim(`${INDENT}${words.slotsHint}`)] },
      );
      if (picked[0] === BACK || picked.length === 0) return 'back';
      state.slots = picked;
      return 'next';
    },
    async () => {
      // A fill takes its skeleton's mode, and blocks joined with another module's take theirs: anything else is FILE_DOUBLE_OWNER.
      const forced =
        state.part === PART.slots
          ? skeletons()[0]?.file.mode
          : state.part !== PART.template
            ? sharedBlocks()?.mode
            : undefined;
      if (forced !== undefined) {
        state.mode = forced;
        return 'skip';
      }
      const answer = await select(
        words.mode,
        MODES.map((mode) => ({ value: mode, ...words.modes[mode as keyof typeof words.modes] })),
        { back: true, initial: state.mode ?? defaultMode(state.part as Part) },
      );
      if (answer.value !== BACK && answer.value !== QUIT) state.mode = answer.value as FileMode;
      return answered(answer.value);
    },
    conditionStep('requires', words.requires),
    conditionStep('requiresAny', words.requiresAny),
    conditionStep('unless', words.unless),
    async () => {
      const answer = await select(
        words.root,
        [
          { value: OPTION.no, ...words.rootNo, recommended: true },
          { value: OPTION.yes, ...words.rootYes },
        ],
        { back: true, initial: state.root ? OPTION.yes : OPTION.no },
      );
      if (answer.value === OPTION.yes || answer.value === OPTION.no) state.root = answer.value === OPTION.yes;
      return answered(answer.value);
    },
    async () => {
      const taken = takenParts(ctx, module);
      const suffix = module.id.split('-').slice(1).join('-') || module.id;
      let warning: string[] = [];
      for (;;) {
        const value = await input(words.name, {
          initial: state.name ?? partName(state.part as Part, state.path as string, taken, suffix),
          hint: words.nameHint,
          required: true,
          preamble: warning,
        });
        if (value === BACK) return 'back';
        const name = value.trim();
        if (!taken.includes(name) && isInside(name)) {
          state.name = name;
          return 'next';
        }
        warning = [`${INDENT}${ui.warn(isInside(name) ? words.nameTaken(name) : words.badPath(name))}`];
      }
    },
  ]);
  if (result !== 'done') return result;

  const path = state.path as string;
  const part = state.part as Part;
  const name = state.name as string;
  const isBlock = BLOCK_PARTS.includes(part);
  const conditions = conditionsOfState(state);
  const folder = isBlock ? DIR.blocks : DIR.files;
  const file = `${folder}/${name}`;
  const skeleton: Change = {
    kind: 'new-file',
    path: `${DIR.modules}/${module.id}/${file}`,
    content: skeletonFor(part, path, state.slots),
  };

  const rawFiles = (readManifest(ctx, module.id).files ?? []) as Record<string, unknown>[];
  const same = rawFiles.find((entry) => entry.path === path && sameConditions(entry, conditions));
  const assemble = part === PART.template ? undefined : (part as string);
  let entryChange: Change;
  if (same === undefined) {
    entryChange = {
      kind: 'add-file',
      moduleId: module.id,
      file: {
        path,
        ...(part === PART.template ? { template: name } : {}),
        mode: state.mode,
        ...(assemble !== undefined && assemble !== ASSEMBLE.markdown ? { assemble } : {}),
        ...(isBlock ? { blocks: [name] } : {}),
        ...conditions,
        ...(state.root ? { at: AT_ROOT } : {}),
      },
    };
  } else if (isBlock && Array.isArray(same.blocks) && (same.assemble ?? ASSEMBLE.markdown) === assemble) {
    // The same entry already exists: the block joins it instead of becoming a second claim on the path.
    entryChange = {
      kind: 'patch-entry',
      moduleId: module.id,
      list: 'files',
      match: { path, conditions },
      set: {
        blocks: [...(same.blocks as unknown[]), name],
      },
    };
  } else {
    return notice(words.declared, words.declaredBody(path));
  }

  return confirmChanges(
    ctx,
    words.title(module.id, path),
    [entryChange, skeleton],
    [
      words.next.write(`${DIR.modules}/${module.id}/${file}`),
      ...(part === PART.slots ? [words.next.fill] : []),
      text.manifest.next.test,
      words.next.prompt(module.id, file, path),
    ],
  );
}

async function retireFile(ctx: Ctx): Promise<Result> {
  const { retireFile: words } = text;
  const module = await pickModule(ctx, words.pickModule);
  if (typeof module === 'string') return module;
  if (module.files.length === 0) return notice(words.pick, [text.manifest.empty]);

  const answer = await select(
    words.pick,
    module.files.map((file, index) => ({
      value: String(index),
      label: file.path,
      hint: [
        file.template ?? (file.blocks ?? []).map((block) => block.name).join(', '),
        [
          ...(file.requires ?? []),
          ...(file.requiresAny ?? []).map((c) => `${c}?`),
          ...(file.unless ?? []).map((c) => `!${c}`),
        ].join(' ') || words.always,
      ].join(` ${SYMBOL.bullet} `),
    })),
    { back: true },
  );
  if (answer.value === BACK) return 'back';
  if (answer.value === QUIT) return 'quit';

  const file = module.files[Number(answer.value)] as ModuleFile;
  const conditions = { requires: file.requires, requiresAny: file.requiresAny, unless: file.unless };
  const parts = file.template
    ? [`${DIR.modules}/${module.id}/${DIR.files}/${file.template}`]
    : (file.blocks ?? []).map((block) => `${DIR.modules}/${module.id}/${DIR.blocks}/${block.name}`);
  const templatePath = file.template ? join(ctx.root, parts[0] as string) : undefined;
  const isSkeleton =
    templatePath !== undefined &&
    existsSync(templatePath) &&
    slotNames(readFileSync(templatePath, ENCODING), file.path).length > 0;

  return confirmChanges(
    ctx,
    words.title(module.id, file.path),
    [{ kind: 'remove-file', moduleId: module.id, path: file.path, conditions }],
    [
      ...parts.map((part) => words.next.kept(part)),
      ...(isSkeleton ? [words.next.slots(file.path)] : []),
      text.manifest.next.test,
    ],
  );
}

const TOOL_NAME = /^[a-z0-9@][a-z0-9@./-]*$/;

// A pinned entry is a decision a person makes and canon refresh never moves: a Docker image's major, chosen by its support window.
async function addTool(ctx: Ctx): Promise<Result> {
  const { tool: words } = text;
  const manifest = loadVersions(ctx.root);
  const taken = [...Object.keys(manifest.packages), ...Object.keys(manifest.tools ?? {})];
  const used = usedTemplateValues(manifest);
  const state: { name?: string; source?: string; resolved?: string; templateValue?: string } = {};

  const validated =
    (
      field: 'name' | 'source' | 'resolved' | 'templateValue',
      question: string,
      hint: string,
      initial: () => string,
      problem: (value: string) => string | undefined,
    ): Step =>
    async () => {
      let warning: string[] = [];
      for (;;) {
        const value = await input(question, {
          initial: state[field] ?? initial(),
          hint,
          required: true,
          preamble: warning,
        });
        if (value === BACK) return 'back';
        const trimmed = value.trim();
        const found = problem(trimmed);
        if (found === undefined) {
          state[field] = trimmed;
          return 'next';
        }
        warning = [`${INDENT}${ui.warn(found)}`];
      }
    };

  const result = await wizard([
    validated(
      'name',
      words.name,
      words.nameHint,
      () => '',
      (value) =>
        !TOOL_NAME.test(value) ? words.badName(value) : taken.includes(value) ? words.nameTaken(value) : undefined,
    ),
    validated(
      'source',
      words.source,
      words.sourceHint,
      () => `${TOOL_SOURCE_PREFIX}${state.name}`,
      () => undefined,
    ),
    validated(
      'resolved',
      words.resolved,
      words.resolvedHint,
      () => '',
      () => undefined,
    ),
    validated(
      'templateValue',
      words.templateValue,
      words.templateValueHint,
      () => templateValueFor(state.name ?? ''),
      (value) => {
        const problem = templateValueProblem(value, used);
        if (problem === undefined) return undefined;
        return problem.kind === 'shape'
          ? text.library.templateValueShape(value)
          : text.library.templateValueTaken(value, problem.by);
      },
    ),
  ]);
  if (result !== 'done') return result;

  const name = state.name as string;
  const templateValue = state.templateValue as string;
  return confirmChanges(
    ctx,
    words.title(name),
    [
      {
        kind: 'add-packages',
        section: VERSION_SECTION.tools,
        entries: {
          [name]: {
            channel: CHANNEL.pinned,
            source: state.source,
            resolved: state.resolved,
            resolvedAt: today(),
            templateValue,
          },
        },
      },
    ],
    [words.next.use(templateValue), words.next.pinned],
  );
}

// Rejected modules are never offered: the catalog test refuses them in a recipe, and the matrix would test what nobody wants.
const moduleChoices = (catalog: Map<string, CanonModule>): Choice[] =>
  [...catalog.values()]
    .filter((module) => module.status !== STATUS.rejected && module.kind !== MODULE_KIND.machine)
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((module) => ({ value: module.id, label: module.id, hint: module.category ?? module.kind }));

async function pickBase(question: string, bases: string[], initial?: string): Promise<string> {
  const { matrixCase: words } = text;
  const answer = await select(
    question,
    [DEFAULT_RECIPE, ...bases.filter((base) => base !== DEFAULT_RECIPE)].map((base) => ({
      value: base,
      label: base === DEFAULT_RECIPE ? words.defaultBase(base) : base,
    })),
    { back: true, initial: initial ?? DEFAULT_RECIPE },
  );
  return answer.value;
}

// Picks modules, re-asking while create would refuse them, so what is written is a selection create accepts.
async function pickSelection(
  catalog: Map<string, CanonModule>,
  question: string,
  hint: string,
  initial: string[],
  topology: string,
  rigor?: string,
): Promise<string[]> {
  let chosen = initial;
  let warning: string[] = [];
  for (;;) {
    const picked = await multiSelect(question, moduleChoices(catalog), {
      initial: chosen,
      back: true,
      preamble: [ui.dim(`${INDENT}${hint}`), ...warning],
    });
    if (picked[0] === BACK || picked.length === 0) return [BACK];
    // The starting recipe's order is kept (core first, as the recipes are written); additions go last.
    const ordered = [...initial.filter((id) => picked.includes(id)), ...picked.filter((id) => !initial.includes(id))];
    const problem = selectionProblem(ordered, catalog, topology, rigor);
    if (problem === undefined) return ordered;
    chosen = ordered;
    warning = [`${INDENT}${ui.warn(text.matrixCase.invalid(problem))}`];
  }
}

async function addMatrixCase(ctx: Ctx): Promise<Result> {
  const { matrixCase: words } = text;
  const catalog = loadModules(ctx.root);
  const recipes = loadRecipes(ctx.root);
  const spec = loadMatrixSpec(ctx.root);
  const state: {
    kind?: string;
    first?: string;
    second?: string;
    base?: string;
    id?: string;
    modules?: string[];
    rigor?: string;
    why?: string;
  } = {};
  const isPair = (): boolean => state.kind === MATRIX_LIST.pairs;
  const topologyOf = (): string => recipes.get(state.base ?? DEFAULT_RECIPE)?.topology ?? TOPOLOGY.singleApp;

  const result = await wizard([
    async () => {
      const answer = await select(
        words.kind,
        [
          { value: MATRIX_LIST.pairs, ...words.pair, recommended: true },
          { value: MATRIX_LIST.extra, ...words.extra },
        ],
        { back: true, ...(state.kind ? { initial: state.kind } : {}) },
      );
      if (answer.value !== BACK && answer.value !== QUIT) state.kind = answer.value;
      return answered(answer.value);
    },
    async () => {
      if (!isPair()) return 'skip';
      const answer = await select(words.first, moduleChoices(catalog), {
        back: true,
        ...(state.first ? { initial: state.first } : {}),
      });
      if (answer.value !== BACK && answer.value !== QUIT) state.first = answer.value;
      return answered(answer.value);
    },
    async () => {
      if (!isPair()) return 'skip';
      const firstCategory = catalog.get(state.first as string)?.category;
      const choices = moduleChoices(catalog).filter(
        (choice) =>
          choice.value !== state.first &&
          (firstCategory === undefined || catalog.get(choice.value)?.category !== firstCategory),
      );
      const answer = await select(words.second, choices, {
        back: true,
        ...(state.second ? { initial: state.second } : {}),
      });
      if (answer.value !== BACK && answer.value !== QUIT) state.second = answer.value;
      return answered(answer.value);
    },
    async () => {
      const base = await pickBase(words.base, spec.bases, state.base);
      if (base !== BACK && base !== QUIT) state.base = base;
      return answered(base);
    },
    async () => {
      if (isPair()) return 'skip';
      const id = await askId(words.id, words.idHint, state.id ?? '', (candidate) =>
        spec.extra.some((entry) => entry.id === candidate),
      );
      if (id !== BACK) state.id = id;
      return answered(id);
    },
    async () => {
      const modules = isPair()
        ? [...(recipes.get(state.base as string)?.modules ?? []), state.first as string, state.second as string]
        : undefined;
      if (modules !== undefined) {
        // A pair is the base plus both modules: refused here rather than at matrix time.
        const problem = selectionProblem([...new Set(modules)], catalog, topologyOf());
        if (problem === undefined) return 'skip';
        const outcome = await notice(words.invalid(problem), []);
        return outcome === 'quit' ? 'quit' : 'back';
      }
      const picked = await pickSelection(
        catalog,
        words.modules,
        words.modulesHint,
        state.modules ?? recipes.get(state.base as string)?.modules ?? [],
        topologyOf(),
      );
      if (picked[0] === BACK) return 'back';
      state.modules = picked;
      return 'next';
    },
    async () => {
      if (isPair()) return 'skip';
      const answer = await select(
        words.rigor,
        Object.values(RIGOR).map((rigor) => ({ value: rigor, label: rigor })),
        { back: true, initial: state.rigor ?? RIGOR.experiment },
      );
      if (answer.value !== BACK && answer.value !== QUIT) state.rigor = answer.value;
      return answered(answer.value);
    },
    async () => {
      const value = await input(words.why, { initial: state.why ?? '', hint: words.whyHint, required: true });
      if (value !== BACK) state.why = value.trim();
      return answered(value);
    },
  ]);
  if (result !== 'done') return result;

  const base = state.base === DEFAULT_RECIPE ? {} : { base: state.base };
  const entry = isPair()
    ? { modules: [state.first, state.second], why: state.why, ...base }
    : {
        id: state.id,
        why: state.why,
        modules: state.modules,
        ...(state.rigor === RIGOR.production ? { rigor: state.rigor } : {}),
        ...base,
      };
  const label = isPair() ? `${state.first} + ${state.second}` : (state.id as string);
  const only = isPair() ? (state.second as string) : ((state.modules ?? []).at(-1) as string);

  return confirmChanges(
    ctx,
    words.title(label),
    [{ kind: 'add-matrix', list: state.kind as MatrixList, entry }],
    [words.next.run(only)],
  );
}

async function addRecipe(ctx: Ctx): Promise<Result> {
  const { recipe: words } = text;
  const catalog = loadModules(ctx.root);
  const recipes = loadRecipes(ctx.root);
  const state: {
    id?: string;
    name?: string;
    description?: string;
    topology?: string;
    from?: string;
    modules?: string[];
    rigor?: string;
    coverage?: string;
  } = {};

  const result = await wizard([
    async () => {
      const id = await askId(words.id, words.idHint, state.id ?? '', (candidate) => recipes.has(candidate));
      if (id !== BACK) state.id = id;
      return answered(id);
    },
    async () => {
      const value = await input(words.name, { initial: state.name ?? '', hint: words.nameHint, required: true });
      if (value !== BACK) state.name = value.trim();
      return answered(value);
    },
    async () => {
      const value = await input(words.description, {
        initial: state.description ?? '',
        hint: words.descriptionHint,
        required: true,
      });
      if (value !== BACK) state.description = value.trim();
      return answered(value);
    },
    async () => {
      const answer = await select(
        words.topology,
        [TOPOLOGY.singleApp, TOPOLOGY.monorepo].map((topology) => ({ value: topology, ...words.topologies[topology] })),
        { back: true, initial: state.topology ?? TOPOLOGY.singleApp },
      );
      if (answer.value !== BACK && answer.value !== QUIT) state.topology = answer.value;
      return answered(answer.value);
    },
    async () => {
      const answer = await select(
        words.rigor,
        [RIGOR.experiment, RIGOR.production].map((rigor) => ({
          value: rigor,
          ...words.rigors[rigor],
          ...(rigor === RIGOR.experiment ? { recommended: true } : {}),
        })),
        { back: true, initial: state.rigor ?? RIGOR.experiment },
      );
      if (answer.value !== BACK && answer.value !== QUIT) state.rigor = answer.value;
      return answered(answer.value);
    },
    async () => {
      const answer = await select(
        words.startFrom,
        [
          ...[...recipes.values()]
            .filter((recipe) => recipe.topology === state.topology)
            .map((recipe) => ({ value: recipe.id, label: recipe.id, hint: recipe.name })),
          { value: OPTION.none, ...words.scratch },
        ],
        { back: true, ...(state.from ? { initial: state.from } : {}) },
      );
      if (answer.value !== BACK && answer.value !== QUIT) {
        if (answer.value !== state.from) state.modules = undefined;
        state.from = answer.value;
      }
      return answered(answer.value);
    },
    async () => {
      const initial =
        state.modules ??
        (state.from === OPTION.none ? [CORE_MODULE] : (recipes.get(state.from as string)?.modules ?? []));
      const picked = await pickSelection(
        catalog,
        words.modules,
        words.modulesHint,
        initial,
        state.topology as string,
        state.rigor,
      );
      if (picked[0] === BACK) return 'back';
      state.modules = picked;
      return 'next';
    },
    async () => {
      const answer = await select(
        words.coverage,
        [
          { value: COVERAGE.case, ...words.coverageCase, recommended: true },
          { value: COVERAGE.base, ...words.coverageBase },
        ],
        { back: true, initial: state.coverage ?? COVERAGE.case },
      );
      if (answer.value !== BACK && answer.value !== QUIT) state.coverage = answer.value;
      return answered(answer.value);
    },
  ]);
  if (result !== 'done') return result;

  const id = state.id as string;
  const recipe = recipeEntry({
    id,
    name: state.name as string,
    description: state.description as string,
    topology: state.topology as string,
    modules: state.modules as string[],
    asks: [ANSWER.projectName],
    ...(state.rigor === undefined ? {} : { rigor: state.rigor }),
  });
  const asBase = state.coverage === COVERAGE.base;

  return confirmChanges(
    ctx,
    words.title(id),
    [
      { kind: 'new-file', path: `${DIR.recipes}/${id}${JSON_EXTENSION}`, content: formatJson(recipe) },
      asBase
        ? { kind: 'add-matrix' as const, list: MATRIX_LIST.bases, entry: id }
        : {
            kind: 'add-matrix' as const,
            list: MATRIX_LIST.extra,
            entry: recipeCase({ id, name: state.name as string }),
          },
    ],
    [words.next.create(id), ...(asBase ? [words.next.matrix, words.next.pinned] : [words.next.case(id)])],
  );
}

const RECIPE_FIELD = {
  name: 'name',
  description: 'description',
  modules: 'modules',
  rigor: 'rigor',
  matrix: 'matrix',
} as const;

type RecipeField = (typeof RECIPE_FIELD)[keyof typeof RECIPE_FIELD];

const listedRecipes = (ctx: Ctx, except: string[] = []): Recipe[] =>
  [...loadRecipes(ctx.root).values()]
    .filter((recipe) => recipe.status !== STATUS.rejected && !except.includes(recipe.id))
    .sort((a, b) => a.id.localeCompare(b.id));

async function pickRecipe(ctx: Ctx, question: string, except: string[] = []): Promise<Recipe | Result> {
  const listed = listedRecipes(ctx, except);
  if (listed.length === 0) return 'back';
  const answer = await select(
    question,
    listed.map((recipe) => ({ value: recipe.id, label: recipe.id, hint: recipe.name })),
    { back: true },
  );
  if (answer.value === BACK) return 'back';
  if (answer.value === QUIT) return 'quit';
  return listed.find((recipe) => recipe.id === answer.value) as Recipe;
}

// A recipe is a base, or the case that creates it as it is; the default recipe is the implicit base.
function coverageOf(spec: MatrixSpec, recipe: Recipe): string | undefined {
  if (recipe.id === DEFAULT_RECIPE || spec.bases.includes(recipe.id)) return COVERAGE.base;
  return spec.extra.some((entry) => entry.base === recipe.id && entry.modules === undefined)
    ? COVERAGE.case
    : undefined;
}

async function modifyRecipe(ctx: Ctx): Promise<Result> {
  const { modifyRecipe: words, recipe: recipeWords } = text;
  const picked = await pickRecipe(ctx, words.pick);
  if (typeof picked === 'string') return picked;
  const recipe = picked;
  const catalog = loadModules(ctx.root);
  const spec = loadMatrixSpec(ctx.root);
  const coverage = coverageOf(spec, recipe);

  const fields = Object.values(RECIPE_FIELD).filter(
    (field) => field !== RECIPE_FIELD.matrix || recipe.id !== DEFAULT_RECIPE,
  );
  const current: Record<RecipeField, unknown> = {
    name: recipe.name,
    description: recipe.description,
    modules: recipe.modules,
    rigor: recipe.rigor ?? RIGOR.experiment,
    matrix: coverage === undefined ? words.matrixNow.none : words.matrixNow[coverage as keyof typeof words.matrixNow],
  };
  const answer = await select(
    words.pickField,
    fields.map((field) => ({
      value: field,
      label: field,
      hint: `${words.fields[field]} ${SYMBOL.bullet} ${shortValue(current[field])}`,
    })),
    { back: true },
  );
  if (answer.value === BACK) return 'back';
  if (answer.value === QUIT) return 'quit';
  const field = answer.value as RecipeField;

  const unchanged = (): Promise<Result> => notice(text.manifest.unchangedTitle, [text.manifest.unchanged]);
  const next = [words.next.create(recipe.id)];
  let changes: Change[];

  if (field === RECIPE_FIELD.name || field === RECIPE_FIELD.description) {
    const value = await input(recipeWords[field], {
      initial: String(current[field]),
      hint: field === RECIPE_FIELD.name ? recipeWords.nameHint : recipeWords.descriptionHint,
      required: true,
    });
    if (value === BACK) return 'back';
    if (value.trim() === current[field]) return unchanged();
    changes = [{ kind: 'patch-recipe', id: recipe.id, set: { [field]: value.trim() } }];
  } else if (field === RECIPE_FIELD.modules) {
    const chosen = await pickSelection(
      catalog,
      recipeWords.modules,
      recipeWords.modulesHint,
      recipe.modules,
      recipe.topology,
      recipe.rigor,
    );
    if (chosen[0] === BACK) return 'back';
    if (samePair(chosen, recipe.modules)) return unchanged();
    changes = [{ kind: 'patch-recipe', id: recipe.id, set: { modules: chosen } }];
    next.push(words.next.matrix(recipe.id));
  } else if (field === RECIPE_FIELD.rigor) {
    const choice = await select(
      recipeWords.rigor,
      [RIGOR.experiment, RIGOR.production].map((rigor) => ({ value: rigor, ...recipeWords.rigors[rigor] })),
      { back: true, initial: String(current.rigor) },
    );
    if (choice.value === BACK) return 'back';
    if (choice.value === QUIT) return 'quit';
    if (choice.value === current.rigor) return unchanged();
    const problem = selectionProblem(recipe.modules, catalog, recipe.topology, choice.value);
    if (problem !== undefined) return notice(text.notice.cannotApply, [recipeWords.rigorRefused(problem)]);
    changes = [
      {
        kind: 'patch-recipe',
        id: recipe.id,
        ...(choice.value === RIGOR.experiment ? { unset: ['rigor'] } : { set: { rigor: choice.value } }),
      },
    ];
    next.push(words.next.matrix(recipe.id));
  } else {
    const choice = await select(
      recipeWords.coverage,
      [
        { value: COVERAGE.case, ...recipeWords.coverageCase },
        { value: COVERAGE.base, ...recipeWords.coverageBase },
      ],
      { back: true, ...(coverage === undefined ? {} : { initial: coverage }) },
    );
    if (choice.value === BACK) return 'back';
    if (choice.value === QUIT) return 'quit';
    if (choice.value === coverage) return unchanged();
    const cases = spec.extra.filter((entry) => entry.base === recipe.id && entry.modules === undefined);
    const toBase = choice.value === COVERAGE.base;
    changes = [
      ...(coverage === COVERAGE.case
        ? cases.map((entry) => ({ kind: 'remove-matrix' as const, list: MATRIX_LIST.extra, entry }))
        : []),
      ...(coverage === COVERAGE.base
        ? [{ kind: 'remove-matrix' as const, list: MATRIX_LIST.bases, entry: recipe.id }]
        : []),
      toBase
        ? { kind: 'add-matrix' as const, list: MATRIX_LIST.bases, entry: recipe.id }
        : { kind: 'add-matrix' as const, list: MATRIX_LIST.extra, entry: recipeCase(recipe) },
    ];
    next.push(words.next.matrix(recipe.id), ...(toBase ? [words.next.pinned] : []));
  }

  return confirmChanges(ctx, words.change(recipe.id, field), changes, next);
}

async function retireRecipe(ctx: Ctx): Promise<Result> {
  const { retireRecipe: words, impact: impactWords } = text;
  const spec = loadMatrixSpec(ctx.root);
  const state: { recipe?: Recipe; reason?: string } = {};

  const result = await wizard([
    async () => {
      const picked = await pickRecipe(ctx, words.pick, [DEFAULT_RECIPE]);
      if (typeof picked === 'string') return picked === 'quit' ? 'quit' : 'back';
      state.recipe = picked;
      return 'next';
    },
    async () => {
      const recipe = state.recipe as Recipe;
      const entries = matrixEntriesOf(spec, recipe.id);
      const impact: ImpactLine[] = [
        ...(entries.length === 0
          ? []
          : [{ level: 'warn' as const, text: words.matrixEntries(entries.length), orphan: false }]),
        { level: 'info', text: words.keeps, orphan: false },
        { level: 'info', text: impactWords.projectsUntouchedShort, orphan: false },
      ];
      const answer = await select(
        words.impactTitle(recipe.name),
        [
          { value: OPTION.go, label: words.go, recommended: true },
          { value: OPTION.pick, label: text.retireLibrary.pickAnother },
        ],
        { back: true, preamble: ['', ...impact.map((line) => `${INDENT}${INDENT}${renderImpact(line)}`)] },
      );
      if (answer.value === OPTION.pick) return 'back';
      return answered(answer.value);
    },
    async () => {
      const value = await input(words.reason, { initial: state.reason ?? '', hint: words.reasonHint, required: true });
      if (value !== BACK) state.reason = value.trim();
      return answered(value);
    },
  ]);
  if (result !== 'done') return result;

  const recipe = state.recipe as Recipe;
  const retired = { at: today(), reason: state.reason };

  return confirmChanges(
    ctx,
    words.title(recipe.id),
    [
      { kind: 'patch-recipe', id: recipe.id, set: { status: STATUS.rejected, retired } },
      ...matrixEntriesOf(spec, recipe.id).map(({ list, entry }) => ({ kind: 'remove-matrix' as const, list, entry })),
    ],
    [words.next.menu, words.next.test],
  );
}

const CATEGORY_FIELD = {
  title: 'title',
  position: 'position',
  preselected: 'preselected',
  requires: 'requires',
  requiresAny: 'requiresAny',
} as const;

type CategoryField = (typeof CATEGORY_FIELD)[keyof typeof CATEGORY_FIELD];

async function modifyCategory(ctx: Ctx): Promise<Result> {
  const { modifyCategory: words } = text;
  const state: { area?: Area; category?: string } = {};

  const picked = await wizard([
    async () => pickArea(state, text.pickArea),
    async () => pickCategory(ctx, state, words.pick, false),
  ]);
  if (picked !== 'done') return picked;

  const category = ctx.categories.find((candidate) => candidate.id === state.category) as CategoryWithOptions;
  const current: Record<CategoryField, unknown> = {
    title: category.title,
    position: category.order,
    preselected: category.preselected ? words.yes : words.no,
    requires: category.requires,
    requiresAny: category.requiresAny,
  };

  const answer = await select(
    words.pickField,
    Object.values(CATEGORY_FIELD).map((field) => ({
      value: field,
      label: field,
      hint: `${words.fields[field]} ${SYMBOL.bullet} ${shortValue(current[field])}`,
    })),
    { back: true },
  );
  if (answer.value === BACK) return 'back';
  if (answer.value === QUIT) return 'quit';
  const field = answer.value as CategoryField;

  let patch: { set: Record<string, unknown>; unset?: string[] };
  if (field === CATEGORY_FIELD.title) {
    const value = await input(words.title, { initial: category.title, required: true });
    if (value === BACK) return 'back';
    patch = { set: { title: value.trim() } };
  } else if (field === CATEGORY_FIELD.position) {
    const neighbours = ctx.categories.filter((candidate) => candidate.area === category.area);
    const order = await pickPosition(ctx, category.area, words.position, {
      self: category.id,
      initial: slotBefore(neighbours, category.id) ?? OPTION.first,
    });
    if (typeof order !== 'number') return order;
    patch = { set: { order } };
  } else if (field === CATEGORY_FIELD.preselected) {
    const choice = await select(
      text.category.activated,
      [
        { value: OPTION.no, ...text.category.activatedNo },
        { value: OPTION.yes, ...text.category.activatedYes },
      ],
      { back: true, initial: category.preselected ? OPTION.yes : OPTION.no },
    );
    if (choice.value === BACK) return 'back';
    if (choice.value === QUIT) return 'quit';
    patch = { set: { preselected: choice.value === OPTION.yes } };
  } else {
    const list = await pickCapabilities(ctx, text.manifest.pick(field), {
      initial: (current[field] as string[] | undefined) ?? [],
    });
    if (list[0] === BACK) return 'back';
    patch = list.length === 0 ? { set: {}, unset: [field] } : { set: { [field]: list } };
  }

  const raw = loadCategories(ctx.root).find((candidate) => candidate.id === category.id) as
    | Record<string, unknown>
    | undefined;
  const key = field === CATEGORY_FIELD.position ? 'order' : field;
  const unchanged =
    (patch.unset !== undefined && raw?.[key] === undefined) ||
    (patch.unset === undefined && JSON.stringify(patch.set[key]) === JSON.stringify(raw?.[key]));
  if (unchanged) return notice(text.manifest.unchangedTitle, [text.manifest.unchanged]);

  return confirmChanges(
    ctx,
    words.change(category.title, field),
    [{ kind: 'patch-category', id: category.id, ...patch }],
    [
      ...(field === CATEGORY_FIELD.requires || field === CATEGORY_FIELD.requiresAny ? [words.next.options] : []),
      text.manifest.next.test,
      words.next.board(text.areas[category.area]),
    ],
  );
}

const route = (action: string, target: string): string => `${action}${ROUTE_SEPARATOR}${target}`;

const entryChoice = (value: string, entry: { label: string; hint?: string }): Choice => ({ value, ...entry });

const ACTIONS: Choice[] = Object.values(ACTION).map((action) => entryChoice(action, text.entry.actions[action]));

const TARGETS: Record<string, Choice[]> = {
  [ACTION.add]: [
    entryChoice(TARGET.library, text.entry.targets.library),
    entryChoice(TARGET.category, text.entry.targets.category),
    entryChoice(TARGET.file, text.entry.targets.file),
    entryChoice(TARGET.tool, text.entry.targets.tool),
    entryChoice(TARGET.matrixCase, text.entry.targets.matrixCase),
    entryChoice(TARGET.recipe, text.entry.targets.recipe),
    entryChoice(TARGET.skill, text.entry.targets.skill),
    entryChoice(TARGET.rule, text.entry.targets.rule),
  ],
  [ACTION.retire]: [
    entryChoice(TARGET.library, { label: text.entry.targets.library.label }),
    entryChoice(TARGET.category, { label: text.entry.targets.category.label }),
    entryChoice(TARGET.file, { label: text.entry.targets.file.label }),
    entryChoice(TARGET.recipe, text.entry.targets.recipeRetire),
    entryChoice(TARGET.skill, text.entry.targets.skill),
    entryChoice(TARGET.rule, text.entry.targets.rule),
  ],
  [ACTION.modify]: [
    entryChoice(TARGET.manifest, text.entry.targets.manifest),
    entryChoice(TARGET.category, text.entry.targets.categoryModify),
    entryChoice(TARGET.recipe, text.entry.targets.recipeModify),
    entryChoice(TARGET.open, text.entry.targets.open),
    entryChoice(TARGET.recommended, text.entry.targets.recommended),
    entryChoice(TARGET.status, text.status.target),
    entryChoice(TARGET.version, text.entry.targets.version),
    entryChoice(TARGET.biome, text.entry.targets.biome),
    entryChoice(TARGET.rule, text.entry.targets.ruleInstructions),
    entryChoice(TARGET.template, text.entry.targets.template),
  ],
};

export async function runCatalog(canonRoot: string): Promise<void> {
  const ctx: Ctx = { root: canonRoot, categories: loadCatalog(canonRoot), written: [], saved: [], printed: [] };
  screen.enter();

  try {
    for (;;) {
      const action = await select(text.entry.question, ACTIONS, { back: true });
      if (action.value === BACK || action.value === QUIT) break;

      const target = await select(text.entry.verbQuestion(action.label.toLowerCase()), TARGETS[action.value] ?? [], {
        back: true,
      });
      if (target.value === QUIT) break;
      if (target.value === BACK) continue;

      const run: Record<string, () => Promise<Result | NewCategory>> = {
        [route(ACTION.add, TARGET.library)]: () => addModule(ctx),
        [route(ACTION.add, TARGET.category)]: () => addCategory(ctx),
        [route(ACTION.add, TARGET.file)]: () => addFile(ctx),
        [route(ACTION.add, TARGET.tool)]: () => addTool(ctx),
        [route(ACTION.add, TARGET.matrixCase)]: () => addMatrixCase(ctx),
        [route(ACTION.add, TARGET.recipe)]: () => addRecipe(ctx),
        [route(ACTION.add, TARGET.skill)]: () => addSkill(ctx),
        [route(ACTION.add, TARGET.rule)]: () => addAgentRule(ctx),
        [route(ACTION.retire, TARGET.library)]: () => retireModule(ctx),
        [route(ACTION.retire, TARGET.category)]: () => retireCategory(ctx),
        [route(ACTION.retire, TARGET.file)]: () => retireFile(ctx),
        [route(ACTION.retire, TARGET.recipe)]: () => retireRecipe(ctx),
        [route(ACTION.retire, TARGET.skill)]: () => retireSkill(ctx),
        [route(ACTION.retire, TARGET.rule)]: () => retireAgentRule(ctx),
        [route(ACTION.modify, TARGET.manifest)]: () => modifyManifest(ctx),
        [route(ACTION.modify, TARGET.category)]: () => modifyCategory(ctx),
        [route(ACTION.modify, TARGET.recipe)]: () => modifyRecipe(ctx),
        [route(ACTION.modify, TARGET.open)]: () => openModule(ctx),
        [route(ACTION.modify, TARGET.recommended)]: () => changeRecommended(ctx),
        [route(ACTION.modify, TARGET.status)]: () => changeStatus(ctx),
        [route(ACTION.modify, TARGET.version)]: () => modifyVersion(ctx),
        [route(ACTION.modify, TARGET.biome)]: () =>
          showGuide(ctx, text.modifyTemplate.biomeTitle, `${DIR.modules}/${CORE_MODULE}/${FILE.guide}`),
        [route(ACTION.modify, TARGET.rule)]: () => modifyAgentRule(ctx),
        [route(ACTION.modify, TARGET.template)]: () => modifyTemplate(ctx),
      };

      const outcome = await run[route(action.value, target.value)]?.();
      if (outcome === 'quit') break;
    }
  } finally {
    screen.leave();
  }

  for (const line of ctx.printed) ui.say(line);
  ui.say();
  if (ctx.written.length > 0) {
    ui.say(`${INDENT}${ui.ok(SYMBOL.check)} ${text.entry.updated}`);
    for (const path of ctx.written) ui.say(`${INDENT}${INDENT}${path}`);
    ui.say(`${INDENT}${ui.dim(text.entry.updatedHint)}`);
  }
  if (ctx.saved.length > 0) {
    ui.say(`${INDENT}${ui.ok(SYMBOL.check)} ${text.entry.previewSaved}`);
    for (const path of ctx.saved) ui.say(`${INDENT}${INDENT}${path}`);
  }
  if (ctx.written.length === 0 && ctx.saved.length === 0 && ctx.printed.length === 0) {
    ui.say(`${INDENT}${ui.dim(text.entry.noChanges)}`);
  }
  ui.say();
}
