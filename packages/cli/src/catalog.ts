import { CAPABILITY, RIGOR, STATUS, TOPOLOGY } from './constants.ts';
import { messages } from './messages.ts';
import type { CanonModule, Category, ModuleFile } from './modules.ts';
import { loadCategories, loadModules, satisfies } from './modules.ts';
import type { Choice } from './prompt.ts';

export type { Category };
export { satisfies };

export type CategoryWithOptions = Category & { options: CanonModule[] };

// Capabilities no module provides: canon itself sets them, so the catalog check must not flag them as orphans.
export const SYSTEM_CAPABILITIES = new Set<string>([
  CAPABILITY.typescript,
  CAPABILITY.rigorProduction,
  CAPABILITY.scaffold,
  CAPABILITY.monorepo,
]);

// Rigor is a user answer turned into a capability; the base level adds nothing.
export const RIGOR_CAPABILITIES: Record<string, string[]> = {
  [RIGOR.experiment]: [],
  [RIGOR.production]: [CAPABILITY.rigorProduction],
};

export function applicableFiles(module: CanonModule, capabilities: Set<string>): ModuleFile[] {
  return module.files.filter((file) => satisfies(file, capabilities));
}

export function availableOptions(category: CategoryWithOptions, capabilities: Set<string>): CanonModule[] {
  if (!satisfies(category, capabilities)) return [];
  return category.options.filter((option) => satisfies(option, capabilities));
}

export function isRecommended(option: CanonModule, capabilities: Set<string>): boolean {
  if (option.recommended === true) return true;
  if (option.recommended === undefined) return false;
  return option.recommended.some((capability) => capabilities.has(capability));
}

export function capabilitiesFor(modules: CanonModule[], rigor: string | number | undefined): Set<string> {
  return new Set([
    ...modules.flatMap((module) => module.provides),
    ...(modules.some((module) => module.scaffold !== undefined) ? [CAPABILITY.scaffold] : []),
    ...(RIGOR_CAPABILITIES[String(rigor)] ?? []),
  ]);
}

// What every context has whatever its app: the rigor and, in a monorepo, the topology itself. It is also what
// `resolveSelection` starts from, before any module has provided anything.
export function universalCapabilities(rigor: string | number | undefined, topology: string): Set<string> {
  const universal = capabilitiesFor([], rigor);
  if (topology === TOPOLOGY.monorepo) universal.add(CAPABILITY.monorepo);
  return universal;
}

// Repeats until nothing new enters: an auto module can provide the capability another one needs.
export function withAutoModules(
  ids: string[],
  catalog: Map<string, CanonModule>,
  rigor?: string | number,
  topology: string = TOPOLOGY.singleApp,
): string[] {
  const chosen = new Set(ids);
  const candidates = [...catalog.values()].filter(
    (module) => module.auto === true && module.status !== STATUS.rejected,
  );

  for (let grew = true; grew; ) {
    grew = false;
    const capabilities = new Set([
      ...capabilitiesFor(
        [...chosen].flatMap((id) => catalog.get(id) ?? []),
        rigor,
      ),
      ...universalCapabilities(rigor, topology),
    ]);
    for (const module of candidates) {
      if (chosen.has(module.id) || !satisfies(module, capabilities)) continue;
      chosen.add(module.id);
      grew = true;
    }
  }

  return [...chosen];
}

export function resolveVariant(
  option: { variants?: Record<string, string> },
  capabilities: Set<string>,
): string | undefined {
  if (option.variants === undefined) return undefined;
  const match = Object.entries(option.variants).find(([capability]) => capabilities.has(capability));
  return match?.[1];
}

export function toChoice(option: CanonModule, capabilities: Set<string>): Choice {
  const hint = [option.bestFor, option.status === STATUS.trial ? messages.menu.trial : undefined]
    .filter(Boolean)
    .join(' · ');
  return {
    value: option.id,
    label: option.label ?? option.id,
    ...(hint === '' ? {} : { hint }),
    recommended: isRecommended(option, capabilities),
  };
}

// Retired entries are filtered only here: `loadModules` still returns them so `canon why` and `canon update` keep working on old projects.
export function loadCatalog(canonRoot: string): CategoryWithOptions[] {
  const categories = loadCategories(canonRoot).filter((category) => category.retired === undefined);
  const modules = [...loadModules(canonRoot).values()].filter((module) => module.status !== STATUS.rejected);

  return categories.map((category) => ({
    ...category,
    options: modules.filter((module) => module.category === category.id).sort(byOrder),
  }));
}

// Ordered options first, then the rest as they were read: a category that sets no `order` keeps its menu as it is.
export function byOrder(a: CanonModule, b: CanonModule): number {
  if (a.order === undefined || b.order === undefined) {
    return a.order === undefined && b.order === undefined ? 0 : a.order === undefined ? 1 : -1;
  }
  return a.order - b.order;
}

export const autoModules = (canonRoot: string): CanonModule[] =>
  [...loadModules(canonRoot).values()].filter((module) => module.auto === true && module.status !== STATUS.rejected);
