import { existsSync, readFileSync } from 'node:fs';
import { loadCatalog } from './catalog.ts';
import { samePair } from './catalog-matrix.ts';
import type { EntryMatch } from './catalog-open.ts';
import type { MatrixList, VersionSection } from './constants.ts';
import {
  CATEGORY_FIELD_AFTER,
  DIR,
  ENCODING,
  type EntryList,
  ERROR_CODE,
  FILE,
  JSON_EXTENSION,
  MATRIX_LIST,
  MODULE_FIELD_AFTER,
  SYMBOL,
  VERSION_SECTION,
} from './constants.ts';
import { CanonError, formatJson, inline, safeJoin } from './core.ts';
import { restoreCatalogFiles, writeCatalogFiles } from './engine.ts';
import { loadMatrixSpec } from './matrix.ts';
import { messages } from './messages.ts';
import type { Conditions } from './modules.ts';
import { loadRecipes } from './modules.ts';

type Json = Record<string, unknown>;

type BlockEntry = Conditions & { name: string };

// The target file is always named: a rule that landed in `.mcp.json`'s block list would break its generation.
export type Change =
  | { kind: 'new-module'; id: string; module: Json }
  | { kind: 'patch-module'; id: string; set?: Json; unset?: string[] }
  | { kind: 'new-category'; entry: Json }
  | { kind: 'patch-category'; id: string; set: Json; unset?: string[] }
  // `tools` holds what the project does not install from npm: Docker images, actions, Python tools.
  | { kind: 'add-packages'; entries: Json; section?: VersionSection }
  | { kind: 'patch-blocks'; moduleId: string; file: string; add?: string | BlockEntry; remove?: string }
  | { kind: 'add-file'; moduleId: string; file: Json }
  // Removing a file declaration never deletes its template. One path can have several entries with different
  // conditions (one per framework), so `conditions` names which one when the path alone does not.
  | { kind: 'remove-file'; moduleId: string; path: string; conditions?: Conditions }
  | { kind: 'new-file'; path: string; content: string }
  | { kind: 'add-matrix'; list: MatrixList; entry: string | Json }
  // The entry as it is in matrix.json: a base is its recipe id, the others compare whole.
  | { kind: 'remove-matrix'; list: MatrixList; entry: string | Json }
  | { kind: 'patch-recipe'; id: string; set?: Json; unset?: string[] }
  // One entry of `files` or `commands`, or one block of a file entry, named by what it is and its conditions.
  | {
      kind: 'patch-entry';
      moduleId: string;
      list: EntryList;
      match: EntryMatch;
      block?: string;
      set?: Json;
      unset?: string[];
    };

export { formatJson };

export type FileWrite = { path: string; content: string };

export type ChangeView = { path: string; lines: string[]; note?: string };

const PREVIEW_LINES = 14;

const modulePath = (id: string): string => `${DIR.modules}/${id}/${FILE.module}`;
const recipePath = (id: string): string => `${DIR.recipes}/${id}${JSON_EXTENSION}`;

const fail = (code: keyof typeof ERROR_CODE, message: string): CanonError => new CanonError(ERROR_CODE[code], message);

const diffAdd = (key: string, value: unknown): string => `${SYMBOL.diffAdd} ${JSON.stringify(key)}: ${inline(value)}`;
const diffRemove = (text: string): string => `${SYMBOL.diffRemove} ${text}`;
const jsonLines = (value: Json): string[] => formatJson(value).trimEnd().split('\n');

const CONDITION_FIELDS = ['requires', 'requiresAny', 'unless'] as const;

const conditionKey = (entry: Conditions): string =>
  JSON.stringify(CONDITION_FIELDS.map((field) => [...(entry[field] ?? [])].sort()));

// Keys keep their place; a new one goes after its anchor, or where a removed key was, or last.
function mergeKeys(original: Json, set: Json, unset: string[], anchors: Record<string, string> = {}): Json {
  const fresh = Object.keys(set).filter((key) => !(key in original));
  const placed = new Set<string>();
  const result: [string, unknown][] = [];
  const place = (key: string): void => {
    if (placed.has(key)) return;
    placed.add(key);
    result.push([key, set[key]]);
  };

  for (const [key, value] of Object.entries(original)) {
    if (unset.includes(key)) {
      for (const candidate of fresh) if (anchors[candidate] === undefined) place(candidate);
      continue;
    }
    result.push([key, key in set ? set[key] : value]);
    for (const candidate of fresh) if (anchors[candidate] === key) place(candidate);
  }
  for (const candidate of fresh) place(candidate);

  return Object.fromEntries(result);
}

// The same entry twice: a base by its id, a case by its id, a pair by its modules in either order and its base.
const sameMatrixEntry = (list: MatrixList, item: string | Json, entry: string | Json): boolean => {
  if (typeof item === 'string' || typeof entry === 'string') return item === entry;
  if (list === MATRIX_LIST.extra) return item.id === entry.id;
  return samePair(item.modules as string[], entry.modules as string[]) && item.base === entry.base;
};

const matrixLabel = (entry: string | Json): string =>
  typeof entry === 'string' ? entry : String(entry.id ?? (entry.modules as string[] | undefined)?.join(' + ') ?? '');

const entryLabel = (match: EntryMatch, block?: string): string =>
  `${match.path ?? (match.run ?? []).join(' ')}${block === undefined ? '' : ` › ${block}`}`;

// An entry of `files` is its path plus its conditions: the same path with other conditions is a twin, not a duplicate.
export const sameConditions = (a: Conditions, b: Conditions): boolean => conditionKey(a) === conditionKey(b);

// Changes apply in order and each sees the previous result, so two edits to the same file accumulate.
export function materialize(root: string, changes: Change[]): FileWrite[] {
  const working = new Map<string, string>();

  const read = (path: string): string | undefined => {
    const pending = working.get(path);
    if (pending !== undefined) return pending;
    const onDisk = safeJoin(root, path);
    return existsSync(onDisk) ? readFileSync(onDisk, ENCODING) : undefined;
  };

  const readJson = (path: string): Json => {
    const text = read(path);
    if (text === undefined) throw fail('CATALOG_FILE_MISSING', messages.catalogChanges.fileMissing(path));
    return JSON.parse(text) as Json;
  };

  const writeJson = (path: string, value: Json): void => {
    working.set(path, formatJson(value, read(path)));
  };

  const list = (value: Json, field: string, path: string): Json[] => {
    const found = value[field];
    if (!Array.isArray(found)) throw fail('CATALOG_INVALID', messages.catalogChanges.notAList(path, field));
    return found as Json[];
  };

  for (const change of changes) {
    switch (change.kind) {
      case 'new-module': {
        const path = modulePath(change.id);
        if (read(path) !== undefined) throw fail('MODULE_DUPLICATE', messages.catalogChanges.moduleExists(change.id));
        writeJson(path, change.module);
        break;
      }

      case 'patch-module': {
        const path = modulePath(change.id);
        writeJson(path, mergeKeys(readJson(path), change.set ?? {}, change.unset ?? [], MODULE_FIELD_AFTER));
        break;
      }

      case 'new-category': {
        const file = readJson(FILE.categories);
        const categories = list(file, 'categories', FILE.categories);
        if (categories.some((category) => category.id === change.entry.id)) {
          throw fail('CATEGORY_DUPLICATE', messages.catalogChanges.categoryExists(String(change.entry.id)));
        }
        writeJson(FILE.categories, { ...file, categories: [...categories, change.entry] });
        break;
      }

      case 'patch-category': {
        const file = readJson(FILE.categories);
        const categories = list(file, 'categories', FILE.categories);
        if (!categories.some((category) => category.id === change.id)) {
          throw fail('CATEGORY_UNKNOWN', messages.catalogChanges.categoryUnknown(change.id));
        }
        writeJson(FILE.categories, {
          ...file,
          categories: categories.map((category) =>
            category.id === change.id
              ? mergeKeys(category, change.set, change.unset ?? [], CATEGORY_FIELD_AFTER)
              : category,
          ),
        });
        break;
      }

      case 'add-packages': {
        const file = readJson(FILE.versions);
        const section = change.section ?? VERSION_SECTION.packages;
        const current = (file[section] ?? {}) as Json;
        // A name that already has a version keeps it: that is `canon refresh`'s call.
        const missing = Object.fromEntries(Object.entries(change.entries).filter(([name]) => !(name in current)));
        if (Object.keys(missing).length > 0) {
          writeJson(FILE.versions, { ...file, [section]: { ...current, ...missing } });
        }
        break;
      }

      case 'patch-blocks': {
        const path = modulePath(change.moduleId);
        const module = readJson(path);
        // Every entry of the path gets the block: AGENTS.md has one for a single app and one for a monorepo.
        const targets = list(module, 'files', path).filter(
          (file) => file.path === change.file && Array.isArray(file.blocks),
        );
        if (targets.length === 0)
          throw fail('CATALOG_INVALID', messages.catalogChanges.notBlockBased(path, change.file));

        const nameOf = (entry: string | Json): string => (typeof entry === 'string' ? entry : String(entry.name));

        for (const target of targets) {
          let blocks = target.blocks as (string | Json)[];
          if (
            change.add !== undefined &&
            !blocks.some((entry) => nameOf(entry) === nameOf(change.add as string | Json))
          ) {
            blocks = [...blocks, change.add as string | Json];
          }
          if (change.remove !== undefined) blocks = blocks.filter((entry) => nameOf(entry) !== change.remove);
          target.blocks = blocks;
        }

        writeJson(path, module);
        break;
      }

      case 'add-file': {
        const path = modulePath(change.moduleId);
        const module = readJson(path);
        const files = list(module, 'files', path);
        if (files.some((file) => file.path === change.file.path && sameConditions(file, change.file))) {
          throw fail('FILE_DUPLICATE', messages.catalogChanges.fileDeclared(path, String(change.file.path)));
        }
        writeJson(path, { ...module, files: [...files, change.file] });
        break;
      }

      case 'remove-file': {
        const path = modulePath(change.moduleId);
        const module = readJson(path);
        const files = list(module, 'files', path);
        const { conditions } = change;
        const matches = files.filter(
          (file) => file.path === change.path && (conditions === undefined || sameConditions(file, conditions)),
        );
        if (matches.length === 0) {
          throw fail('FILE_UNKNOWN', messages.catalogChanges.fileNotDeclared(path, change.path));
        }
        if (matches.length > 1) {
          throw fail('FILE_AMBIGUOUS', messages.catalogChanges.fileAmbiguous(path, change.path, matches.length));
        }
        writeJson(path, { ...module, files: files.filter((file) => file !== matches[0]) });
        break;
      }

      case 'add-matrix': {
        const text = read(FILE.matrix);
        const file = text === undefined ? { bases: [], extra: [], pairs: [] } : (JSON.parse(text) as Json);
        const current = (file[change.list] ?? []) as (string | Json)[];
        const { entry } = change;
        const clash = current.some((item) => sameMatrixEntry(change.list, item, entry));
        if (clash)
          throw fail('MATRIX_DUPLICATE', messages.catalogChanges.matrixDuplicate(change.list, matrixLabel(entry)));
        writeJson(FILE.matrix, { ...file, [change.list]: [...current, entry] });
        break;
      }

      case 'remove-matrix': {
        const text = read(FILE.matrix);
        const file = text === undefined ? { bases: [], extra: [], pairs: [] } : (JSON.parse(text) as Json);
        const current = (file[change.list] ?? []) as (string | Json)[];
        const kept = current.filter((item) => !sameMatrixEntry(change.list, item, change.entry));
        if (kept.length === current.length) {
          throw fail('MATRIX_UNKNOWN', messages.catalogChanges.matrixUnknown(change.list, matrixLabel(change.entry)));
        }
        writeJson(FILE.matrix, { ...file, [change.list]: kept });
        break;
      }

      case 'patch-recipe': {
        const path = recipePath(change.id);
        writeJson(path, mergeKeys(readJson(path), change.set ?? {}, change.unset ?? []));
        break;
      }

      case 'patch-entry': {
        const path = modulePath(change.moduleId);
        const module = readJson(path);
        const entries = (module[change.list] ?? []) as Json[];
        const { match } = change;
        const label = entryLabel(match, change.block);
        const matches = entries.filter(
          (entry) =>
            (match.path === undefined || entry.path === match.path) &&
            (match.run === undefined || JSON.stringify(entry.run) === JSON.stringify(match.run)) &&
            sameConditions(entry, match.conditions),
        );
        if (matches.length === 0) throw fail('ENTRY_UNKNOWN', messages.catalogChanges.entryUnknown(path, label));
        if (matches.length > 1) {
          throw fail('ENTRY_AMBIGUOUS', messages.catalogChanges.entryAmbiguous(path, label, matches.length));
        }

        const target = matches[0] as Json;
        const patch = (value: Json): Json => mergeKeys(value, change.set ?? {}, change.unset ?? []);
        let updated = target;
        if (change.block === undefined) {
          updated = patch(target);
        } else {
          const blocks = (target.blocks ?? []) as (string | Json)[];
          const index = blocks.findIndex((entry) => typeof entry !== 'string' && entry.name === change.block);
          if (index < 0) throw fail('ENTRY_UNKNOWN', messages.catalogChanges.entryUnknown(path, label));
          updated = { ...target, blocks: blocks.map((entry, at) => (at === index ? patch(entry as Json) : entry)) };
        }

        writeJson(path, { ...module, [change.list]: entries.map((entry) => (entry === target ? updated : entry)) });
        break;
      }

      case 'new-file': {
        if (read(change.path) !== undefined) throw fail('FILE_EXISTS', messages.catalogChanges.fileExists(change.path));
        working.set(change.path, change.content);
        break;
      }
    }
  }

  return [...working].map(([path, content]) => ({ path, content }));
}

// Rolls everything back when the catalog stops loading: an invalid `module.json` would break every canon command.
export function applyChanges(root: string, changes: Change[]): string[] {
  const files = materialize(root, changes);
  const snapshot = writeCatalogFiles(root, files);

  try {
    loadCatalog(root);
    loadMatrixSpec(root);
    loadRecipes(root);
  } catch (error) {
    restoreCatalogFiles(root, snapshot);
    const detail = error instanceof Error ? error.message : String(error);
    throw fail('CATALOG_INVALID', messages.catalogChanges.nothingWritten(detail));
  }

  return files.map((file) => file.path);
}

function describeOne(change: Change): ChangeView {
  const { notes } = messages.catalogChanges;

  switch (change.kind) {
    case 'new-module':
      return { path: modulePath(change.id), note: notes.newEntry, lines: jsonLines(change.module) };

    case 'patch-module':
      return {
        path: modulePath(change.id),
        note: notes.modified,
        lines: [
          ...Object.entries(change.set ?? {}).map(([key, value]) => diffAdd(key, value)),
          ...(change.unset ?? []).map((key) => diffRemove(JSON.stringify(key))),
        ],
      };

    case 'new-category':
      return { path: FILE.categories, note: notes.newCategory, lines: jsonLines(change.entry) };

    case 'patch-category':
      return {
        path: FILE.categories,
        note: notes.inEntry(change.id),
        lines: [
          ...Object.entries(change.set).map(([key, value]) => diffAdd(key, value)),
          ...(change.unset ?? []).map((key) => diffRemove(JSON.stringify(key))),
        ],
      };

    case 'add-packages':
      return {
        path: FILE.versions,
        note: notes.addedTo(change.section ?? VERSION_SECTION.packages),
        lines: jsonLines(change.entries),
      };

    case 'patch-blocks':
      return {
        path: modulePath(change.moduleId),
        note: notes.blocksOf(change.file),
        lines: [
          ...(change.add === undefined ? [] : [`${SYMBOL.diffAdd} ${inline(change.add)}`]),
          ...(change.remove === undefined ? [] : [diffRemove(JSON.stringify(change.remove))]),
        ],
      };

    case 'add-file':
      return { path: modulePath(change.moduleId), note: notes.newFileEntry, lines: jsonLines(change.file) };

    case 'remove-file':
      return {
        path: modulePath(change.moduleId),
        note: notes.removedFromFiles,
        lines: [diffRemove(JSON.stringify(change.path))],
      };

    case 'add-matrix':
      return {
        path: FILE.matrix,
        note: notes.addedTo(change.list),
        lines:
          typeof change.entry === 'string'
            ? [`${SYMBOL.diffAdd} ${JSON.stringify(change.entry)}`]
            : jsonLines(change.entry),
      };

    case 'remove-matrix':
      return {
        path: FILE.matrix,
        note: notes.removedFrom(change.list),
        lines: [diffRemove(typeof change.entry === 'string' ? JSON.stringify(change.entry) : inline(change.entry))],
      };

    case 'patch-recipe':
      return {
        path: recipePath(change.id),
        note: notes.modified,
        lines: [
          ...Object.entries(change.set ?? {}).map(([key, value]) => diffAdd(key, value)),
          ...(change.unset ?? []).map((key) => diffRemove(JSON.stringify(key))),
        ],
      };

    case 'patch-entry':
      return {
        path: modulePath(change.moduleId),
        note: notes.inEntry(entryLabel(change.match, change.block)),
        lines: [
          ...Object.entries(change.set ?? {}).map(([key, value]) => diffAdd(key, value)),
          ...(change.unset ?? []).map((key) => diffRemove(JSON.stringify(key))),
        ],
      };

    case 'new-file': {
      const lines = change.content.trimEnd().split('\n');
      return {
        path: change.path,
        note: notes.newEntry,
        lines: lines.length > PREVIEW_LINES ? [...lines.slice(0, PREVIEW_LINES), SYMBOL.ellipsis] : lines,
      };
    }
  }
}

export function describeChanges(changes: Change[]): ChangeView[] {
  return changes.map(describeOne);
}
