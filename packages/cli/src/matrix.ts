import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { CategoryWithOptions } from './catalog.ts';
import {
  availableOptions,
  capabilitiesFor,
  isRecommended,
  satisfies,
  universalCapabilities,
  withAutoModules,
} from './catalog.ts';
import {
  DEFAULT_RIGOR,
  ENCODING,
  ERROR_CODE,
  FILE,
  MATRIX_KIND,
  type MatrixKind,
  RIGOR,
  TOPOLOGY,
} from './constants.ts';
import { CanonError } from './core.ts';
import { messages } from './messages.ts';
import type { CanonModule } from './modules.ts';

export type MatrixCase = { id: string; kind: MatrixKind; modules: string[]; rigor: string; topology: string };

export type MatrixSpec = {
  // Recipes whose cases are generated besides the default's (an API has no web category to vary from Angular).
  bases: string[];
  // Fixed cases no category explains (a project without a framework, production rigor). No `modules` means the base.
  extra: { id: string; why: string; base?: string; modules?: string[]; rigor?: string }[];
  // Two modules from different categories that are known to meet in one project.
  pairs: { modules: [string, string]; why: string; base?: string }[];
};

export type CaseResult = {
  kind: MatrixKind;
  modules: string[];
  rigor: string;
  // Absent in results written before the monorepo existed: those were all single apps.
  topology?: string;
  passed: boolean;
  failedStep?: string;
  at: string;
  canon: { commit: string; dirty: boolean };
  // What versions.json resolved when the case ran, so evidence can be told stale later.
  versions: Record<string, string>;
  // What the case was built from (see fingerprint.ts): `--changed` repeats the ones whose fingerprint moved. Absent in
  // results written before it existed.
  fingerprint?: string;
};

export type MatrixResults = { schemaVersion: 1; results: Record<string, CaseResult> };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isStrings = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === 'string');

function invalid(path: string, reason: string): CanonError {
  return new CanonError(ERROR_CODE.MATRIX_INVALID, messages.matrix.invalid(path, reason));
}

export function loadMatrixSpec(canonRoot: string): MatrixSpec {
  const path = join(canonRoot, FILE.matrix);
  if (!existsSync(path)) return { bases: [], extra: [], pairs: [] };

  const raw: unknown = JSON.parse(readFileSync(path, ENCODING));
  if (!isRecord(raw)) throw invalid(path, messages.matrix.notObject);

  const extra = raw.extra ?? [];
  const pairs = raw.pairs ?? [];
  const bases = raw.bases ?? [];
  if (!Array.isArray(extra) || !Array.isArray(pairs)) throw invalid(path, messages.matrix.notLists);
  if (!isStrings(bases)) throw invalid(path, messages.matrix.badBases);
  const baseOf = (entry: Record<string, unknown>): { base?: string } =>
    typeof entry.base === 'string' ? { base: entry.base } : {};

  return {
    bases,
    extra: extra.map((entry, index) => {
      if (!isRecord(entry) || typeof entry.id !== 'string' || typeof entry.why !== 'string') {
        throw invalid(path, messages.matrix.badExtra(index));
      }
      if (entry.modules !== undefined && !isStrings(entry.modules))
        throw invalid(path, messages.matrix.badExtra(index));
      if (entry.rigor !== undefined && !Object.values(RIGOR).some((rigor) => rigor === entry.rigor)) {
        throw invalid(path, messages.matrix.badExtra(index));
      }
      return {
        id: entry.id,
        why: entry.why,
        ...(entry.modules === undefined ? {} : { modules: entry.modules }),
        ...(typeof entry.rigor === 'string' ? { rigor: entry.rigor } : {}),
        ...baseOf(entry),
      };
    }),
    pairs: pairs.map((entry, index) => {
      const modules = isRecord(entry) ? entry.modules : undefined;
      if (!isRecord(entry) || typeof entry.why !== 'string' || !isStrings(modules) || modules.length !== 2) {
        throw invalid(path, messages.matrix.badPair(index));
      }
      return { modules: [modules[0] as string, modules[1] as string], why: entry.why, ...baseOf(entry) };
    }),
  };
}

export type RecipeBase = { id: string; modules: string[]; topology?: string; rigor?: string };

export type CaseInput = {
  categories: CategoryWithOptions[];
  catalog: Map<string, CanonModule>;
  // The modules of the default recipe: every case is this, changed in one way.
  base: string[];
  baseTopology?: string;
  // Other recipes treated the same way; their case ids start with the recipe id.
  others?: RecipeBase[];
  // Recipes an `extra` or a pair may start from without being varied themselves.
  recipes?: RecipeBase[];
  spec: MatrixSpec;
};

const product = (lists: string[][]): string[][] =>
  lists.reduce<string[][]>(
    (combinations, list) => combinations.flatMap((prefix) => list.map((item) => [...prefix, item])),
    [[]],
  );

// One case per way the menu can differ from the default, so a new module adds its case without code.
export function matrixCases(input: CaseInput): MatrixCase[] {
  const { categories, catalog, base, others = [], recipes = [], spec } = input;
  const known = [...others, ...recipes];
  const baseTopology = input.baseTopology ?? TOPOLOGY.singleApp;
  const categoryOf = (id: string): CategoryWithOptions | undefined =>
    categories.find((category) => category.options.some((option) => option.id === id));
  const capabilitiesOf = (ids: string[], topology: string, rigor: string = DEFAULT_RIGOR): Set<string> =>
    new Set([
      ...capabilitiesFor(
        withAutoModules(ids, catalog, rigor, topology).flatMap((id) => catalog.get(id) ?? []),
        rigor,
      ),
      ...universalCapabilities(rigor, topology),
    ]);
  // A category holds one decision: placing a module takes the place of whatever the category had.
  const place = (ids: string[], ...added: string[]): string[] => {
    const taken = new Set(added.flatMap((id) => categoryOf(id)?.id ?? []));
    return [...ids.filter((id) => !taken.has(categoryOf(id)?.id ?? '')), ...added];
  };

  // What the menu does when a choice goes away: whatever needed it goes too (no database, so no ORM).
  const withoutOrphans = (ids: string[], topology: string, rigor: string = DEFAULT_RIGOR): string[] => {
    const capabilities = capabilitiesOf(ids, topology, rigor);
    const kept = ids.filter((id) => {
      const module = catalog.get(id);
      return module === undefined || satisfies(module, capabilities);
    });
    return kept.length === ids.length ? ids : withoutOrphans(kept, topology, rigor);
  };

  // A monorepo needs a foundation that owns an app: one without an `app` cannot be swapped in yet.
  const swappable = (option: CanonModule, topology: string): boolean =>
    topology !== TOPOLOGY.monorepo || option.app !== undefined;

  const cases: MatrixCase[] = [];
  const push = (
    id: string,
    kind: MatrixKind,
    modules: string[],
    topology: string,
    rigor: string = DEFAULT_RIGOR,
  ): void => {
    cases.push({ id, kind, modules, rigor, topology });
  };

  // Every recipe is its own base: its cases are named after it, except the default's, which keep their plain names.
  const generateFrom = (
    recipe: string | undefined,
    base: string[],
    topology: string,
    rigor: string = DEFAULT_RIGOR,
  ): void => {
    const add = (id: string, kind: MatrixKind, modules: string[], at: string): void =>
      push(id, kind, modules, at, rigor);
    const named = (id: string): string => (recipe === undefined ? id : `${recipe}-${id}`);
    add(recipe ?? 'default', MATRIX_KIND.base, base, topology);

    for (const category of categories) {
      const current = base.find((id) => categoryOf(id)?.id === category.id);

      if (category.pivot === true) {
        // A base without this framework category (an API has no web framework) is not turned into one that has it.
        if (current === undefined) continue;
        for (const option of category.options) {
          if (option.id === current || !swappable(option, topology)) continue;
          const reset = base.filter(
            (id) => categories.find((entry) => entry.id === categoryOf(id)?.id)?.area !== category.area,
          );
          const chosen = [...reset, option.id];
          // What the new framework recommends, in menu order, since each pick can unlock the next category.
          for (const web of categories.filter((entry) => entry.area === category.area && entry.pivot !== true)) {
            const capabilities = capabilitiesOf(chosen, topology, rigor);
            const pick = availableOptions(web, capabilities).find((candidate) =>
              isRecommended(candidate, capabilities),
            );
            if (pick !== undefined) chosen.push(pick.id);
          }
          add(named(`with-${option.id}`), MATRIX_KIND.framework, chosen, topology);
        }
        continue;
      }

      const capabilities = capabilitiesOf(base, topology, rigor);
      for (const option of availableOptions(category, capabilities)) {
        if (option.id !== current) {
          add(
            named(`with-${option.id}`),
            MATRIX_KIND.with,
            withoutOrphans(place(base, option.id), topology, rigor),
            topology,
          );
        }
      }
      if (current !== undefined)
        add(
          named(`without-${category.id}`),
          MATRIX_KIND.without,
          withoutOrphans(
            base.filter((id) => id !== current),
            topology,
          ),
          topology,
        );
    }

    // The board can change both frameworks of a monorepo at once (any web with any API), and keeps every other choice
    // that still applies: each combination that swaps more than one framework is a case of its own.
    const pivots = categories
      .filter((category) => category.pivot === true)
      .flatMap((category) => {
        const current = base.find((id) => categoryOf(id)?.id === category.id);
        if (current === undefined) return [];
        const alternatives = category.options.filter((option) => option.id !== current && swappable(option, topology));
        return [{ current, choices: [current, ...alternatives.map((option) => option.id)] }];
      })
      .sort((a, b) => base.indexOf(a.current) - base.indexOf(b.current));
    for (const combination of product(pivots.map((pivot) => pivot.choices))) {
      const swapped = combination.filter((id, index) => id !== pivots[index]?.current);
      if (swapped.length < 2) continue;
      add(
        named(`with-${swapped.join('-')}`),
        MATRIX_KIND.framework,
        withoutOrphans(place(base, ...swapped), topology, rigor),
        topology,
      );
    }
  };

  generateFrom(undefined, base, baseTopology);
  for (const other of others) generateFrom(other.id, other.modules, other.topology ?? TOPOLOGY.singleApp, other.rigor);

  const baseOf = (recipe: string | undefined): string[] =>
    recipe === undefined ? base : (known.find((other) => other.id === recipe)?.modules ?? base);
  const topologyOf = (recipe: string | undefined): string =>
    recipe === undefined ? baseTopology : (known.find((other) => other.id === recipe)?.topology ?? TOPOLOGY.singleApp);
  // A recipe's cases run at the rigor the recipe states, unless the entry says its own.
  const rigorOf = (recipe: string | undefined): string | undefined => known.find((other) => other.id === recipe)?.rigor;
  for (const entry of spec.extra) {
    push(
      entry.id,
      MATRIX_KIND.extra,
      entry.modules ?? baseOf(entry.base),
      topologyOf(entry.base),
      entry.rigor ?? rigorOf(entry.base),
    );
  }
  for (const pair of spec.pairs) {
    push(
      `pair-${pair.modules.join('-')}`,
      MATRIX_KIND.pair,
      place(baseOf(pair.base), ...pair.modules),
      topologyOf(pair.base),
      rigorOf(pair.base),
    );
  }

  // The same selection reached two ways is one project: keep the first name.
  const seen = new Set<string>();
  return cases.filter((entry) => {
    const key = `${entry.topology}|${entry.rigor}|${[...entry.modules].sort().join(',')}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function loadResults(canonRoot: string): MatrixResults {
  const path = join(canonRoot, FILE.matrixResults);
  return parseResults(existsSync(path) ? readFileSync(path, ENCODING) : undefined);
}

export const emptyResults = (): MatrixResults => ({ schemaVersion: 1, results: {} });

export function parseResults(text: string | undefined): MatrixResults {
  if (text === undefined) return emptyResults();
  const raw: unknown = JSON.parse(text);
  if (!isRecord(raw) || !isRecord(raw.results)) return emptyResults();
  return { schemaVersion: 1, results: raw.results as Record<string, CaseResult> };
}

// A full run replaces the file (cases that no longer exist disappear); a partial run only updates its own.
export function mergeResults(previous: MatrixResults, fresh: Record<string, CaseResult>, full: boolean): MatrixResults {
  const merged = full ? fresh : { ...previous.results, ...fresh };
  const sorted = Object.fromEntries(Object.entries(merged).sort(([a], [b]) => a.localeCompare(b)));
  return { schemaVersion: 1, results: sorted };
}
