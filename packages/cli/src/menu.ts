import { basename, dirname } from 'node:path';
import { stdout } from 'node:process';
import type { BoardRow } from './board.ts';
import { board, NONE } from './board.ts';
import type { CategoryWithOptions } from './catalog.ts';
import {
  applicableFiles,
  availableOptions,
  isRecommended,
  loadCatalog,
  RIGOR_CAPABILITIES,
  resolveVariant,
  toChoice,
  withAutoModules,
} from './catalog.ts';
import type { Selection } from './commands.ts';
import { baseAnswers } from './commands.ts';
import {
  ANSWER,
  AREA,
  type Area,
  CAPABILITY,
  CHOICE,
  CORE_MODULE,
  CUSTOM_RECIPE,
  DEFAULT_RECIPE,
  DEFAULT_RIGOR,
  I18N_VARIANTS,
  INDENT,
  KIND,
  LOCALE,
  RIGOR,
  STATUS,
  SYMBOL,
  TOPOLOGY,
} from './constants.ts';
import { ui } from './core.ts';
import type { Checker } from './engine.ts';
import { runCheck } from './engine.ts';
import { checkMachineTools, describeMachine, machineModules } from './machine.ts';
import { messages } from './messages.ts';
import type { CanonModule, Recipe } from './modules.ts';
import { loadCatalogDefaults, loadModules, loadRecipes } from './modules.ts';
import type { Choice } from './prompt.ts';
import { BACK, QUIT, screen, select } from './prompt.ts';
import type { VersionManifest } from './versions.ts';
import { compatError, guardsSummary, loadVersions, resolveVersions, sharedSummary } from './versions.ts';

// Used only when the real terminal width is unknown (no TTY): interactive sessions wrap at their own columns.
const WRAP_WIDTH_FALLBACK = 96;
const ITEM_SEPARATOR = ` ${SYMBOL.bullet} `;
const SCOPE_FOLDER_ROOT = 'apps';
const PROJECT_SCOPE = AREA.project;
const ID_SEPARATOR = ':';
const FIELD_ID = { rigor: 'rigor', locale: 'locale' } as const;

const { menu } = messages;

const KINDS: Choice[] = [
  { value: KIND.default, ...menu.kinds.default, recommended: true },
  { value: KIND.webapp, ...menu.kinds.webapp },
  { value: KIND.api, ...menu.kinds.api },
  { value: KIND.fullstack, ...menu.kinds.fullstack },
  { value: KIND.recipe, ...menu.kinds.recipe },
];

const RIGORS: Choice[] = [
  { value: RIGOR.experiment, ...menu.rigor.experiment, recommended: true },
  { value: RIGOR.production, ...menu.rigor.production },
];

const localeChoices = (recommended: string): Choice[] => [
  { value: LOCALE.esMX, label: menu.locales.esMX, recommended: recommended === LOCALE.esMX },
  { value: LOCALE.enUS, label: menu.locales.enUS, recommended: recommended === LOCALE.enUS },
];

const CONFIRM: Choice[] = [
  { value: CHOICE.create, label: menu.confirm.create, recommended: true },
  { value: CHOICE.adjust, label: menu.confirm.adjust },
  { value: CHOICE.cancel, label: menu.confirm.cancel },
];

const RECIPES_EMPTY: Choice[] = [
  { value: CHOICE.back, label: menu.recipesEmpty.back, recommended: true },
  { value: CHOICE.quit, label: menu.recipesEmpty.quit },
];

const I18N = { variants: I18N_VARIANTS };

type ScopeState = {
  scope: Area;
  title: string;
  folder?: string;
  picks: Map<string, string>;
  capabilities: Set<string>;
  // The catalog's categories in this scope, in catalog order.
  categories: CategoryWithOptions[];
};

const optionIn = (categories: CategoryWithOptions[], id: string): CanonModule | undefined =>
  categories.flatMap((category) => category.options).find((option) => option.id === id);

// Recomputes top to bottom: each category sees the capabilities of the previous ones, so catalog order is dependency order.
// Whatever stops applying is replaced by its recommended option and reported, never changed silently.
function recompute(state: ScopeState, base: Set<string>): string[] {
  const notes: string[] = [];
  state.capabilities = new Set(base);

  for (const category of state.categories) {
    const options = availableOptions(category, state.capabilities);
    const current = state.picks.get(category.id);

    if (options.length === 0) {
      const lost = current === undefined || current === NONE ? undefined : optionIn(state.categories, current);
      if (lost !== undefined) notes.push(menu.noLongerApplies(category.title, lost.label ?? lost.id));
      state.picks.delete(category.id);
      continue;
    }

    let chosen = options.find((option) => option.id === current);

    if (chosen === undefined && current !== NONE) {
      const wanted = category.preselected || category.pivot === true;
      const fallback = wanted
        ? (options.find((option) => isRecommended(option, state.capabilities)) ??
          (category.pivot === true ? options[0] : undefined))
        : undefined;

      const lost = current === undefined ? undefined : optionIn(state.categories, current);
      if (lost !== undefined)
        notes.push(menu.replaced(category.title, lost.label ?? lost.id, fallback?.label ?? menu.none));

      state.picks.set(category.id, fallback?.id ?? NONE);
      chosen = fallback;
    }

    for (const capability of chosen?.provides ?? []) state.capabilities.add(capability);
  }

  return notes;
}

function chosenOptions(state: ScopeState): CanonModule[] {
  return state.categories
    .map((category) => state.picks.get(category.id))
    .filter((id): id is string => id !== undefined && id !== NONE)
    .map((id) => optionIn(state.categories, id))
    .filter((option): option is CanonModule => option !== undefined);
}

function detailOf(option: CanonModule | undefined, capabilities: Set<string>): string | undefined {
  if (option === undefined) return undefined;
  const parts = [resolveVariant(option, capabilities), option.status === STATUS.trial ? menu.trial : undefined];
  const text = parts.filter(Boolean).join(ITEM_SEPARATOR);
  return text === '' ? undefined : text;
}

// The number a chosen option really installs: its own versions.json entry (direct, or through a
// variant), or — for what an `ng add`-style command resolves on its own — the scaffold's number.
function versionLabel(
  option: CanonModule,
  chosen: CanonModule[],
  manifest: VersionManifest,
  capabilities: Set<string>,
): string | undefined {
  const pkgName = resolveVariant(option, capabilities) ?? option.packages?.[0];
  const pinned = pkgName === undefined ? undefined : manifest.packages[pkgName]?.resolved;
  if (pinned !== undefined) return pinned;

  const resolvedVersion = option.resolvedVersion;
  if (resolvedVersion === undefined) return undefined;

  const provider = chosen.find((module) => module.provides.includes(resolvedVersion.by));
  const providerPackage = provider?.packages?.[0];
  const providerVersion = providerPackage === undefined ? undefined : manifest.packages[providerPackage]?.resolved;

  return provider === undefined || providerVersion === undefined
    ? undefined
    : messages.menu.summary.compatibleWith(provider.label ?? provider.id, providerVersion);
}

// Wraps to the real terminal width, not a guess: a line wider than the terminal makes it
// auto-wrap mid-render, which the redraw does not account for and leaves stale text on screen.
export function wrap(items: string[], indent: string, width = stdout.columns ?? WRAP_WIDTH_FALLBACK): string[] {
  const budget = Math.max(1, width - indent.length);
  const lines: string[] = [];
  let current = '';
  for (const item of items) {
    const next = current === '' ? item : `${current}${ITEM_SEPARATOR}${item}`;
    if (next.length > budget && current !== '') {
      lines.push(`${indent}${current}`);
      current = item;
    } else {
      current = next;
    }
  }
  if (current !== '') lines.push(`${indent}${current}`);
  return lines;
}

export async function runMenu(canonRoot: string, name: string): Promise<Selection | undefined> {
  screen.enter();

  try {
    return await flow(canonRoot, name);
  } finally {
    screen.leave();
  }
}

export type Session = {
  kind: string;
  // The recipe the board was seeded from: it is what `.canon.json` records as the origin of the project.
  recipe?: string;
  kindLabel: string;
  fullstack: boolean;
  project: { rigor: string; locale: string };
  apps: ScopeState[];
  domains: ScopeState;
  agents: ScopeState;
  ops: ScopeState;
  notice: string | undefined;
  rows: () => BoardRow[];
  set: (id: string, value: string) => void;
};

const scopeState = (scope: Area, title: string, categories: CategoryWithOptions[]): ScopeState => ({
  scope,
  title,
  picks: new Map(),
  capabilities: new Set(),
  categories,
});

const areaOf = (categories: CategoryWithOptions[], id: string): Area | undefined =>
  categories.find((entry) => entry.options.some((o) => o.id === id))?.area;

// The list prints a hint on the same line as its label and does not wrap it: one line wider than the terminal
// breaks the redraw (see `wrap`). So a recipe shows its first sentence, cut to what is left of the line.
const LIST_LINE_OVERHEAD = 4 + 2 + 1;
const FIRST_SENTENCE = /^.*?\.(?=\s|$)/;

export function recipeHint(
  description: string,
  labelWidth: number,
  columns = stdout.columns ?? WRAP_WIDTH_FALLBACK,
): string {
  const sentence = FIRST_SENTENCE.exec(description)?.[0] ?? description;
  const budget = Math.max(1, columns - LIST_LINE_OVERHEAD - labelWidth);
  return sentence.length <= budget ? sentence : `${sentence.slice(0, budget - 1).trimEnd()}${SYMBOL.ellipsis}`;
}

// What a recipe is on the board: a monorepo has both apps, a single app with only API modules is an API.
export function kindOfRecipe(recipe: Recipe, categories: CategoryWithOptions[]): string {
  if (recipe.topology === TOPOLOGY.monorepo) return KIND.fullstack;
  const areas = new Set(recipe.modules.map((id) => areaOf(categories, id)));
  return areas.has(AREA.api) && !areas.has(AREA.web) ? KIND.api : KIND.webapp;
}

// `seed` is a recipe's modules: a category resolves to the module the recipe names instead of to a recommended one,
// which a trial module never is. The Default and the full-app board start from the Default recipe.
// A recipe session keeps `kind` as `recipe`, so the first screen still highlights Recipes when the person goes back.
export function startSession(canonRoot: string, kind: string, seed: string[] = [], recipe?: Recipe): Session {
  const categories = loadCatalog(canonRoot);
  const defaults = loadCatalogDefaults(canonRoot);
  const inScope = (scope: Area): CategoryWithOptions[] => categories.filter((category) => category.area === scope);
  const shape = recipe === undefined ? kind : kindOfRecipe(recipe, categories);
  const fullstack = shape === KIND.fullstack || shape === KIND.default;
  const appScopes: Area[] = fullstack ? [AREA.web, AREA.api] : shape === KIND.api ? [AREA.api] : [AREA.web];

  const session: Session = {
    kind,
    ...(recipe === undefined ? {} : { recipe: recipe.id }),
    kindLabel: recipe?.name ?? KINDS.find((entry) => entry.value === kind)?.label ?? kind,
    fullstack,
    project: { rigor: recipe?.rigor ?? DEFAULT_RIGOR, locale: defaults.locale },
    apps: appScopes.map((scope) => ({
      scope,
      title: menu.scopes[scope],
      ...(fullstack ? { folder: `${SCOPE_FOLDER_ROOT}/${scope}` } : {}),
      picks: new Map(),
      capabilities: new Set(),
      categories: inScope(scope),
    })),
    domains: scopeState(AREA.project, menu.scopes.project, inScope(AREA.project)),
    agents: scopeState(AREA.agents, menu.scopes.agents, inScope(AREA.agents)),
    ops: scopeState(AREA.ops, menu.scopes.ops, inScope(AREA.ops)),
    notice: undefined,
    rows: () => [],
    set: () => undefined,
  };

  const { apps, domains, agents, ops, project } = session;

  for (const id of seed) {
    const category = categories.find((entry) => entry.options.some((option) => option.id === id));
    const state = [...apps, domains, agents, ops].find((candidate) => candidate.scope === category?.area);
    if (category !== undefined) state?.picks.set(category.id, id);
  }

  // A recipe is the whole stack: a category it names nothing in is "none", not the recommended option.
  if (seed.length > 0) {
    for (const category of categories) {
      const state = [...apps, domains, agents, ops].find((candidate) => candidate.scope === category.area);
      if (state !== undefined && !state.picks.has(category.id)) state.picks.set(category.id, NONE);
    }
  }

  const refresh = (): void => {
    const notes = apps.flatMap((app) => recompute(app, new Set([CAPABILITY.typescript])));
    const shared = new Set([
      ...apps.flatMap((app) => [...app.capabilities]),
      ...(RIGOR_CAPABILITIES[project.rigor] ?? []),
      ...(fullstack ? [CAPABILITY.monorepo] : []),
    ]);
    // Operations go first: what they provide (observability) is required by agent skills.
    const opsNotes = recompute(ops, shared);
    const domainNotes = recompute(domains, shared);
    const provided = new Set([...shared, ...ops.capabilities, ...domains.capabilities]);
    notes.push(...recompute(agents, provided), ...opsNotes, ...domainNotes);
    session.notice = notes.length === 0 ? undefined : notes.join(ITEM_SEPARATOR);
  };

  const fieldsFor = (state: ScopeState): BoardRow[] =>
    state.categories
      .filter((category) => state.picks.has(category.id))
      .map((category) => {
        const options = availableOptions(category, state.capabilities);
        const value = state.picks.get(category.id) ?? NONE;
        return {
          kind: 'field' as const,
          id: `${state.scope}${ID_SEPARATOR}${category.id}`,
          label: category.title,
          options: options.map((option) => toChoice(option, state.capabilities)),
          value,
          optional: category.pivot !== true,
          detail: detailOf(optionIn(state.categories, value), state.capabilities),
        };
      });

  session.rows = () => [
    { kind: 'section', title: menu.fields.project },
    {
      kind: 'field',
      id: `${PROJECT_SCOPE}${ID_SEPARATOR}${FIELD_ID.rigor}`,
      label: menu.fields.rigor,
      options: RIGORS,
      value: project.rigor,
      optional: false,
    },
    {
      kind: 'field',
      id: `${PROJECT_SCOPE}${ID_SEPARATOR}${FIELD_ID.locale}`,
      label: menu.fields.locale,
      options: localeChoices(defaults.locale),
      value: project.locale,
      optional: false,
    },
    ...fieldsFor(domains),
    ...apps.flatMap((app): BoardRow[] => [
      { kind: 'section', title: app.title, ...(app.folder === undefined ? {} : { hint: app.folder }) },
      ...fieldsFor(app),
    ]),
    { kind: 'section', title: menu.scopes.agents, hint: menu.agentsHint },
    ...fieldsFor(agents),
    { kind: 'section', title: menu.scopes.ops },
    ...fieldsFor(ops),
    { kind: 'action', id: CHOICE.continue, label: menu.continue },
  ];

  session.set = (id, value) => {
    const [scope, category] = id.split(ID_SEPARATOR) as [string, string];
    if (scope === PROJECT_SCOPE && category === FIELD_ID.rigor) project.rigor = value;
    else if (scope === PROJECT_SCOPE && category === FIELD_ID.locale) project.locale = value;
    else {
      [...apps, domains, agents, ops].find((candidate) => candidate.scope === scope)?.picks.set(category, value);
    }
    refresh();
  };

  refresh();
  session.notice = undefined;
  return session;
}

export const seedFor = (canonRoot: string, kind: string): string[] =>
  kind === KIND.default || kind === KIND.fullstack ? (loadRecipes(canonRoot).get(DEFAULT_RECIPE)?.modules ?? []) : [];

// Esc goes back keeping what was chosen; q asks first, since the board can hold minutes of decisions.
async function flow(canonRoot: string, name: string): Promise<Selection | undefined> {
  type Step = 'kind' | 'board' | 'confirm';

  let step: Step = 'kind';
  let session: Session | undefined;

  const reallyQuit = async (): Promise<boolean> => {
    if (session === undefined) return true;
    const answer = await select(menu.quitQuestion, [
      { value: CHOICE.no, label: menu.quitNo, recommended: true },
      { value: CHOICE.yes, label: menu.quitYes },
    ]);
    return answer.value === CHOICE.yes;
  };

  for (;;) {
    if (step === 'kind') {
      const answer = await select(`${menu.whatToCreate}${INDENT}${ui.dim(name)}`, KINDS, {
        back: true,
        ...(session === undefined ? {} : { initial: session.kind }),
      });

      // On the first screen there is nothing to lose, so going back means quitting.
      if (answer.value === BACK || answer.value === QUIT) {
        if (await reallyQuit()) return cancelled();
        continue;
      }

      if (answer.value === KIND.recipe) {
        const recipes = [...loadRecipes(canonRoot).values()].filter((recipe) => recipe.status !== STATUS.rejected);
        const labelWidth = Math.max(...recipes.map((recipe) => recipe.name.length));
        const choices: Choice[] = recipes.map((recipe) => ({
          value: recipe.id,
          label: recipe.name,
          hint: recipeHint(recipe.description, labelWidth),
        }));
        const next = await select(menu.recipesTitle, recipes.length === 0 ? RECIPES_EMPTY : choices, {
          ...(recipes.length === 0 ? { preamble: ['', `${INDENT}${ui.dim(menu.noRecipes)}`] } : {}),
          ...(session?.recipe === undefined ? {} : { initial: session.recipe }),
          back: true,
        });
        if (next.value === BACK || next.value === CHOICE.back) continue;
        if (next.value === CHOICE.quit || next.value === QUIT) {
          if (await reallyQuit()) return cancelled();
          continue;
        }
        const picked = recipes.find((recipe) => recipe.id === next.value);
        if (picked === undefined) continue;
        if (session?.recipe !== picked.id) session = startSession(canonRoot, KIND.recipe, picked.modules, picked);
        step = 'board';
        continue;
      }

      if (session?.kind !== answer.value)
        session = startSession(canonRoot, answer.value, seedFor(canonRoot, answer.value));
      step = answer.value === KIND.default ? 'confirm' : 'board';
      continue;
    }

    const current = session as Session;

    if (step === 'board') {
      const action = await board({
        title: name,
        subtitle: current.kindLabel,
        rows: current.rows,
        set: current.set,
        notice: () => current.notice,
      });

      if (action === CHOICE.back) step = 'kind';
      else if (action === CHOICE.quit) {
        if (await reallyQuit()) return cancelled();
      } else step = 'confirm';
      continue;
    }

    const summary = summarize(canonRoot, { name, ...current });
    const answer = await select(menu.createQuestion, CONFIRM, { preamble: summary, back: true });

    if (answer.value === BACK) step = current.kind === KIND.default ? 'kind' : 'board';
    else if (answer.value === CHOICE.adjust) step = 'board';
    else if (answer.value === QUIT || answer.value === CHOICE.cancel) {
      if (await reallyQuit()) return cancelled();
    } else {
      screen.leave();
      for (const line of summary) ui.say(line);
      return selectionForSession(canonRoot, name, current);
    }
  }
}

function cancelled(): undefined {
  screen.leave();
  ui.say();
  ui.say(`${INDENT}${ui.dim(menu.cancelled)}`);
  ui.say();
  return undefined;
}

type Summary = {
  name: string;
  kindLabel: string;
  fullstack: boolean;
  project: { rigor: string; locale: string };
  apps: ScopeState[];
  domains: ScopeState;
  agents: ScopeState;
  ops: ScopeState;
};

export function summarize(
  canonRoot: string,
  { name, kindLabel, fullstack, project, apps, domains, agents, ops }: Summary,
  check: Checker = runCheck,
): string[] {
  const { summary } = menu;
  const lines: string[] = [];
  const topology = fullstack ? TOPOLOGY.monorepo : TOPOLOGY.singleApp;
  const detail = [kindLabel, topology, project.rigor, project.locale].join(ITEM_SEPARATOR);
  const itemIndent = INDENT.repeat(2);
  const manifest = loadVersions(canonRoot);
  const catalog = loadModules(canonRoot);
  const picked = [
    ...apps.flatMap(chosenOptions),
    ...chosenOptions(domains),
    ...chosenOptions(agents),
    ...chosenOptions(ops),
  ].map((option) => option.id);
  const expanded = withAutoModules([CORE_MODULE, ...picked], catalog, project.rigor);
  const compat = resolveVersions(expanded, manifest);
  const shared = sharedSummary(manifest, expanded);

  lines.push('', `${INDENT}${ui.bold(name)}${INDENT}${ui.dim(detail)}`);
  lines.push('', `${INDENT}${ui.accent(summary.shared)}`, ...wrap(shared, itemIndent));
  // The same check `create` makes, shown before the person confirms.
  for (const problem of compat.problems) {
    lines.push(`${itemIndent}${ui.bad(`${SYMBOL.warning} ${compatError(problem).message}`)}`);
  }

  for (const app of apps) {
    const where = app.folder === undefined ? '' : ui.dim(`${INDENT}${app.folder}`);
    const chosen = chosenOptions(app);
    const items = chosen.map((option) => {
      const version = versionLabel(option, chosen, manifest, app.capabilities);
      const label = option.label ?? option.id;
      return version === undefined ? label : `${label} ${version}`;
    });
    const i18n = resolveVariant(I18N, app.capabilities);
    const all = [...items, ...(i18n === undefined ? [] : [summary.i18n(i18n)])];
    lines.push('', `${INDENT}${ui.accent(app.title)}${where}`, ...wrap(all, itemIndent));
  }

  const domainItems = chosenOptions(domains).map((option) => option.label ?? option.id);
  if (domainItems.length > 0) lines.push('', `${INDENT}${ui.accent(summary.domain)}`, ...wrap(domainItems, itemIndent));

  const agentItems = chosenOptions(agents).map((option) => option.label ?? option.id);
  // Incoming skills are the module files that declare `source` and whose `requires` the project meets.
  const skills = chosenOptions(agents).flatMap((option) =>
    applicableFiles(option, agents.capabilities)
      .filter((file) => file.source !== undefined)
      .map((file) => basename(dirname(file.path))),
  );
  lines.push('', `${INDENT}${ui.accent(summary.agents)}`);
  lines.push(
    ...(agentItems.length === 0
      ? [`${itemIndent}${ui.dim(summary.noAgents)}`]
      : wrap([...agentItems, ...(skills.length === 0 ? [] : [summary.skills(skills)])], itemIndent)),
  );

  const opsItems = chosenOptions(ops).map((option) => option.label ?? option.id);
  if (opsItems.length > 0) lines.push('', `${INDENT}${ui.accent(summary.operations)}`, ...wrap(opsItems, itemIndent));

  const tools = machineModules(expanded.flatMap((id) => catalog.get(id) ?? []));
  if (tools.length > 0) {
    const values = baseAnswers(canonRoot, name);
    const report = checkMachineTools(tools, values, check);
    // Plain symbols: `wrap` measures characters, and colour codes would count as width.
    const items = describeMachine(tools, report, process.platform, values).map(
      (line) => `${line.verdict === 'ok' ? SYMBOL.check : SYMBOL.warning} ${line.text}`,
    );
    lines.push('', `${INDENT}${ui.accent(summary.machine)}`, ...wrap(items, itemIndent));
  }

  lines.push('', `${INDENT}${ui.accent(summary.guards)}${INDENT}${guardsSummary(manifest, project.rigor)}`);

  const trials = apps.flatMap(chosenOptions).filter((option) => option.status === STATUS.trial).length;
  const pending = apps
    .flatMap((app) => app.categories.filter((cat) => cat.preselected && app.picks.get(cat.id) === NONE))
    .map((category) => category.title);
  if (trials > 0 || pending.length > 0) {
    const parts = [
      ...(trials > 0 ? [summary.trials(trials)] : []),
      ...(pending.length > 0 ? [summary.unchosen(pending)] : []),
    ];
    lines.push(`${INDENT}${ui.warn(parts.join(ITEM_SEPARATOR))}`);
  }

  return lines;
}

// Every chosen id already comes from the catalog's categories, i.e. a real module, so nothing needs filtering against the catalog.
export function selectionForSession(canonRoot: string, name: string, session: Session): Selection {
  const picks = new Set([
    ...session.apps.flatMap((app) => chosenOptions(app).map((option) => option.id)),
    ...chosenOptions(session.domains).map((option) => option.id),
    ...chosenOptions(session.agents).map((option) => option.id),
    ...chosenOptions(session.ops).map((option) => option.id),
  ]);

  return {
    recipe: session.recipe ?? (session.kind === KIND.default ? DEFAULT_RECIPE : CUSTOM_RECIPE),
    topology: session.fullstack ? TOPOLOGY.monorepo : TOPOLOGY.singleApp,
    modules: [CORE_MODULE, ...[...picks].filter((id) => id !== CORE_MODULE)],
    answers: baseAnswers(canonRoot, name, {
      [ANSWER.locale]: session.project.locale,
      [ANSWER.rigor]: session.project.rigor,
    }),
  };
}
