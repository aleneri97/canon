import type { Change } from './catalog-changes.ts';
import { CAPABILITY_PATTERN, CAPABILITY_SEPARATOR, ENTRY_LIST, type EntryList } from './constants.ts';
import type { CanonModule, Conditions } from './modules.ts';

type Json = Record<string, unknown>;

const REQUIRES = 'requires';

export type ConditionPatch = { set: Json; unset: string[] };

// `requires` is one AND list and `requiresAny` one OR list, so "(A or B) and (C or D)" has no form: that case is `blocked`.
export function widenConditions(
  conditions: Conditions,
  from: string,
  to: string,
): ConditionPatch | 'blocked' | 'untouched' {
  const requires = conditions.requires ?? [];
  const any = conditions.requiresAny ?? [];

  if (any.includes(from)) return any.includes(to) ? 'untouched' : { set: { requiresAny: [...any, to] }, unset: [] };
  if (!requires.includes(from)) return 'untouched';
  if (any.length > 0) return 'blocked';

  const rest = requires.filter((capability) => capability !== from);
  return rest.length > 0
    ? { set: { requires: rest, requiresAny: [from, to] }, unset: [] }
    : { set: { requiresAny: [from, to] }, unset: [REQUIRES] };
}

export type EntryMatch = { path?: string; run?: string[]; conditions: Conditions };

export type OpenItem = { list: EntryList; label: string; match: EntryMatch; block?: string; conditions: Conditions };

const conditionsOf = (entry: Conditions): Conditions => ({
  ...(entry.requires === undefined ? {} : { requires: entry.requires }),
  ...(entry.requiresAny === undefined ? {} : { requiresAny: entry.requiresAny }),
  ...(entry.unless === undefined ? {} : { unless: entry.unless }),
});

const mentions = (entry: Conditions, capability: string): boolean =>
  [...(entry.requires ?? []), ...(entry.requiresAny ?? [])].includes(capability);

export const BLOCK_SEPARATOR = ' › ';

// Blocks come before their entry: the entry's own patch changes the conditions a later match would look for.
export function openTargets(module: CanonModule, capability: string): OpenItem[] {
  const blocks: OpenItem[] = [];
  const entries: OpenItem[] = [];

  for (const file of module.files) {
    const match = { path: file.path, conditions: conditionsOf(file) };
    for (const block of file.blocks ?? []) {
      if (mentions(block, capability)) {
        blocks.push({
          list: ENTRY_LIST.files,
          label: `${file.path}${BLOCK_SEPARATOR}${block.name}`,
          match,
          block: block.name,
          conditions: conditionsOf(block),
        });
      }
    }
    if (mentions(file, capability)) {
      entries.push({ list: ENTRY_LIST.files, label: file.path, match, conditions: match.conditions });
    }
  }

  for (const step of module.commands ?? []) {
    if (mentions(step, capability)) {
      const conditions = conditionsOf(step);
      entries.push({
        list: ENTRY_LIST.commands,
        label: step.run.join(' '),
        match: { run: step.run, conditions },
        conditions,
      });
    }
  }

  return [...blocks, ...entries];
}

// The capabilities a module's conditions name, module level first: the ones it could be opened beside.
export function conditionCapabilities(module: CanonModule): string[] {
  const all = [
    ...module.requires,
    ...(module.requiresAny ?? []),
    ...module.files.flatMap((file) => [
      ...(file.requires ?? []),
      ...(file.requiresAny ?? []),
      ...(file.blocks ?? []).flatMap((block) => [...(block.requires ?? []), ...(block.requiresAny ?? [])]),
    ]),
    ...(module.commands ?? []).flatMap((step) => [...(step.requires ?? []), ...(step.requiresAny ?? [])]),
  ];
  return [...new Set(all)];
}

export const isCapability = (value: string): boolean => CAPABILITY_PATTERN.test(value);

// The capability that names this module among its alternatives (`orm:drizzle`, not `db:relational`), for the other side of a
// conflict: the one named like the module (`db-supabase` → `db:supabase`), else narrowed under its category or its id's
// first word, else any narrowed one, else the last.
export function ownCapability(module: CanonModule): string | undefined {
  const [head, ...rest] = module.id.split('-');
  const name = rest.join('-');
  const prefixes = [module.category, head].filter((prefix) => prefix !== undefined);
  const narrowed = module.provides.filter((capability) => capability.includes(CAPABILITY_SEPARATOR));
  return (
    narrowed.find((capability) => capability.split(CAPABILITY_SEPARATOR).at(-1) === name) ??
    narrowed.find((capability) =>
      prefixes.some((prefix) => capability.startsWith(`${prefix}${CAPABILITY_SEPARATOR}`)),
    ) ??
    narrowed.at(-1) ??
    module.provides.at(-1)
  );
}

// Entries that name no condition at all apply wherever the module does, which stops being right the day it opens to a second
// capability and some of them were written for the first. One path with several such entries cannot be told apart by the
// path, so it is reported, not offered.
export function unconditionedTargets(module: CanonModule): { items: OpenItem[]; ambiguous: string[] } {
  const bare = (entry: Conditions): boolean => Object.keys(conditionsOf(entry)).length === 0;
  const files = module.files.filter(bare);
  const duplicated = new Set(files.map((file) => file.path).filter((path, index, all) => all.indexOf(path) !== index));
  const items: OpenItem[] = [
    ...files
      .filter((file) => !duplicated.has(file.path))
      .map((file) => ({
        list: ENTRY_LIST.files,
        label: file.path,
        match: { path: file.path, conditions: {} },
        conditions: {},
      })),
    ...(module.commands ?? []).filter(bare).map((step) => ({
      list: ENTRY_LIST.commands,
      label: step.run.join(' '),
      match: { run: step.run, conditions: {} },
      conditions: {},
    })),
  ];
  return { items, ambiguous: [...duplicated] };
}

// Marking an entry as specific to a capability is giving it that condition: it stays where it was written for.
export function markChanges(module: CanonModule, capability: string, items: OpenItem[]): Change[] {
  return items.map((item) => ({
    kind: 'patch-entry' as const,
    moduleId: module.id,
    list: item.list,
    match: item.match,
    set: { requires: [capability] },
  }));
}

export function openChanges(
  module: CanonModule,
  from: string,
  to: string,
  shared: OpenItem[],
  marked: OpenItem[] = [],
): Change[] {
  const changes: Change[] = markChanges(module, from, marked);
  for (const item of shared) {
    const patch = widenConditions(item.conditions, from, to);
    if (typeof patch === 'string') continue;
    changes.push({
      kind: 'patch-entry',
      moduleId: module.id,
      list: item.list,
      match: item.match,
      ...(item.block === undefined ? {} : { block: item.block }),
      set: patch.set,
      unset: patch.unset,
    });
  }

  const own = widenConditions({ requires: module.requires, requiresAny: module.requiresAny }, from, to);
  if (typeof own !== 'string') {
    // A module always declares `requires`, even empty.
    const set = own.unset.includes(REQUIRES) ? { ...own.set, requires: [] } : own.set;
    changes.push({ kind: 'patch-module', id: module.id, set });
  }
  return changes;
}
