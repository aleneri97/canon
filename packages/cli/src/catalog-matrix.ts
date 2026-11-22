import { universalCapabilities, withAutoModules } from './catalog.ts';
import { RIGOR, STATUS } from './constants.ts';
import { CanonError } from './core.ts';
import { messages } from './messages.ts';
import type { CanonModule } from './modules.ts';
import { resolveSelection } from './modules.ts';

// The same resolution `canon create` runs, so a recipe or a case the command writes is one create would accept.
export function selectionProblem(
  ids: string[],
  catalog: Map<string, CanonModule>,
  topology: string,
  rigor: string = RIGOR.experiment,
): string | undefined {
  const rejected = ids.find((id) => catalog.get(id)?.status === STATUS.rejected);
  if (rejected !== undefined) return rejected;
  try {
    const expanded = withAutoModules(ids, catalog, rigor, topology);
    resolveSelection(expanded, catalog, universalCapabilities(rigor, topology), topology);
    return undefined;
  } catch (error) {
    if (error instanceof CanonError) return error.message;
    throw error;
  }
}

export const samePair = (a: string[], b: string[]): boolean => [...a].sort().join() === [...b].sort().join();

// A recipe's own fields in the order the existing recipes keep them.
export function recipeEntry(recipe: {
  id: string;
  name: string;
  description: string;
  topology: string;
  modules: string[];
  asks: string[];
  rigor?: string;
}): Record<string, unknown> {
  return {
    id: recipe.id,
    name: recipe.name,
    description: recipe.description,
    status: STATUS.trial,
    topology: recipe.topology,
    modules: recipe.modules,
    asks: recipe.asks,
    // Experiment is what a recipe without a rigor already means: it is not written.
    ...(recipe.rigor === undefined || recipe.rigor === RIGOR.experiment ? {} : { rigor: recipe.rigor }),
  };
}

// The case that creates a recipe as it is: the matrix coverage of a recipe that is not a base.
export const recipeCase = (recipe: { id: string; name: string }): Record<string, unknown> => ({
  id: recipe.id,
  why: messages.catalog.recipe.caseWhy(recipe.name),
  base: recipe.id,
});

// Every entry of matrix.json that starts from the recipe, to take out when it is retired.
export function matrixEntriesOf(
  spec: { bases: string[]; extra: { id: string; base?: string }[]; pairs: { base?: string }[] },
  recipe: string,
): { list: 'bases' | 'extra' | 'pairs'; entry: string | Record<string, unknown> }[] {
  return [
    ...spec.bases.filter((id) => id === recipe).map((id) => ({ list: 'bases' as const, entry: id })),
    ...spec.extra.filter((entry) => entry.base === recipe).map((entry) => ({ list: 'extra' as const, entry })),
    ...spec.pairs.filter((entry) => entry.base === recipe).map((entry) => ({ list: 'pairs' as const, entry })),
  ];
}
