import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { resolve, sep } from 'node:path';
import { DATE_LENGTH, ENCODING, ERROR_CODE, type ErrorCode, ESC, HASH_ALGORITHM, HASH_LENGTH } from './constants.ts';
import { messages } from './messages.ts';

export const today = (): string => new Date().toISOString().slice(0, DATE_LENGTH);

// Never blocks on a missing git identity: callers pick their own fallback.
export function gitUserName(): string | undefined {
  const result = spawnSync('git', ['config', 'user.name'], { encoding: ENCODING });
  const name = (result.stdout ?? '').trim();
  return name === '' ? undefined : name;
}

export class CanonError extends Error {
  readonly code: ErrorCode;

  constructor(code: ErrorCode, message: string) {
    super(message);
    this.name = 'CanonError';
    this.code = code;
  }
}

// A module declares paths as text; without this check "../../.ssh/authorized_keys" would be written.
export function safeJoin(root: string, relative: string): string {
  if (relative.length === 0) {
    throw new CanonError(ERROR_CODE.PATH_EMPTY, messages.errors.pathEmpty);
  }

  const rootResolved = resolve(root);
  const target = resolve(rootResolved, relative);

  if (target !== rootResolved && !target.startsWith(rootResolved + sep)) {
    throw new CanonError(ERROR_CODE.PATH_ESCAPE, messages.errors.pathEscape(relative));
  }

  return target;
}

export function hashContent(content: string): string {
  const digest = createHash(HASH_ALGORITHM).update(content, ENCODING).digest('hex').slice(0, HASH_LENGTH);
  return `${HASH_ALGORITHM}:${digest}`;
}

// Deliberately logic-free: anything conditional belongs in the module, not the template.
export function render(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{\{\s*([a-zA-Z][a-zA-Z0-9_]*)\s*\}\}/g, (_match, name: string) => {
    const value = values[name];

    if (value === undefined) {
      throw new CanonError(ERROR_CODE.TEMPLATE_MISSING_VALUE, messages.errors.templateMissingValue(name));
    }

    return String(value);
  });
}

const WIDTH = 120;
const INDENT = 2;

type Json = Record<string, unknown>;

const isScalar = (value: unknown): boolean => value === null || typeof value !== 'object';

export function inline(value: unknown): string {
  if (isScalar(value)) return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(inline).join(', ')}]`;
  const entries = Object.entries(value as Json);
  if (entries.length === 0) return '{}';
  return `{ ${entries.map(([key, entry]) => `${JSON.stringify(key)}: ${inline(entry)}`).join(', ')} }`;
}

const PATH_SEPARATOR = '\u0000';
const WHITESPACE = /\s/;

// Biome keeps an object open when the file has a line break between its `{` and its first key. This reads that out of
// the text a write replaces: the paths of the objects someone left open, which `formatJson` then keeps open.
function openObjects(text: string): Set<string> {
  const open = new Set<string>();
  let at = 0;

  const skip = (): boolean => {
    let lineBreak = false;
    while (at < text.length && WHITESPACE.test(text.charAt(at))) {
      if (text.charAt(at) === '\n') lineBreak = true;
      at += 1;
    }
    return lineBreak;
  };

  const string = (): void => {
    at += 1;
    while (at < text.length && text.charAt(at) !== '"') at += text.charAt(at) === '\\' ? 2 : 1;
    at += 1;
  };

  const value = (path: string[]): void => {
    const char = text.charAt(at);
    if (char === '"') {
      string();
      return;
    }
    if (char !== '{' && char !== '[') {
      while (at < text.length && !',}]'.includes(text.charAt(at)) && !WHITESPACE.test(text.charAt(at))) at += 1;
      return;
    }
    const isObject = char === '{';
    const closing = isObject ? '}' : ']';
    at += 1;
    if (skip() && isObject && text.charAt(at) !== closing) open.add(path.join(PATH_SEPARATOR));
    let index = 0;
    while (at < text.length && text.charAt(at) !== closing) {
      let step = String(index);
      if (isObject) {
        const from = at + 1;
        string();
        step = text.slice(from, at - 1);
        skip();
        at += 1;
        skip();
      }
      value([...path, step]);
      skip();
      if (text.charAt(at) === ',') at += 1;
      skip();
      index += 1;
    }
    at += 1;
  };

  skip();
  value([]);
  return open;
}

type Layout = { open: Set<string> };

const holdsOpen = (key: string, layout: Layout): boolean =>
  layout.open.has(key) ||
  [...layout.open].some((path) => (key === '' ? path !== '' : path.startsWith(key + PATH_SEPARATOR)));

// `used` is the columns already taken on the value's line: its key, plus a trailing comma only when another element follows.
function layout(
  value: unknown,
  indent: number,
  used: number,
  forceOpen: boolean,
  path: string[],
  kept: Layout,
): string {
  const flat = inline(value);
  const opened = forceOpen || (!isScalar(value) && holdsOpen(path.join(PATH_SEPARATOR), kept));
  if (isScalar(value) || (!opened && indent + used + flat.length <= WIDTH)) return flat;

  const pad = ' '.repeat(indent + INDENT);
  const close = ' '.repeat(indent);

  if (Array.isArray(value)) {
    const rows = value.map(
      (entry, index) =>
        pad + layout(entry, indent + INDENT, index < value.length - 1 ? 1 : 0, false, [...path, String(index)], kept),
    );
    return `[\n${rows.join(',\n')}\n${close}]`;
  }

  const entries = Object.entries(value as Json);
  const rows = entries.map(([key, entry], index) => {
    const prefix = `${JSON.stringify(key)}: `;
    const comma = index < entries.length - 1 ? 1 : 0;
    return `${pad}${prefix}${layout(entry, indent + INDENT, prefix.length + comma, false, [...path, key], kept)}`;
  });
  return `{\n${rows.join(',\n')}\n${close}}`;
}

// Biome always expands `package.json`, as npm does; formatting it any other way would be rewritten on the next `check`.
export const formatPackageJson = (value: unknown): string => `${JSON.stringify(value, null, INDENT)}\n`;

// Mirrors Biome's output so `pnpm check` accepts files written by `canon catalog`. `replacing` is the text this
// replaces, when there is one, so what someone left open on purpose is not collapsed.
export function formatJson(value: unknown, replacing?: string): string {
  const kept = { open: replacing === undefined ? new Set<string>() : openObjects(replacing) };
  return `${layout(value, 0, 0, true, [], kept)}\n`;
}

// Strings come first in the pattern so a `//` inside one (a URL) is kept; only real comments are dropped.
const JSONC_TOKEN = /("(?:[^"\\]|\\.)*")|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g;

// The scaffolders write tsconfig files with comments, which JSON.parse rejects.
export const parseJsonc = (text: string): unknown =>
  JSON.parse(text.replace(JSONC_TOKEN, (_match, kept?: string) => kept ?? ''));

const isPlain = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const sameContent = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

// Objects merge, arrays add up without repeats, `null` deletes a key and any other value is replaced by the later one.
export function deepMerge(earlier: unknown, later: unknown): unknown {
  if (Array.isArray(earlier) && Array.isArray(later)) {
    return [...earlier, ...later.filter((item) => !earlier.some((known) => sameContent(known, item)))];
  }
  if (!isPlain(earlier) || !isPlain(later)) return later;

  const merged: Record<string, unknown> = { ...earlier };
  for (const [key, value] of Object.entries(later)) {
    if (value === null) delete merged[key];
    else if (key in merged) merged[key] = deepMerge(merged[key], value);
    else merged[key] = isPlain(value) ? deepMerge({}, value) : value;
  }
  return merged;
}

// The reverse of `deepMerge`: what is already there wins, so a scaffolder keeps the versions it pinned.
export function deepFill(existing: unknown, incoming: unknown): unknown {
  if (!isPlain(existing) || !isPlain(incoming)) return existing;

  const filled: Record<string, unknown> = { ...existing };
  for (const [key, value] of Object.entries(incoming)) {
    if (value === null) continue;
    filled[key] = key in filled ? deepFill(filled[key], value) : isPlain(value) ? deepMerge({}, value) : value;
  }
  return filled;
}

const RESET = `${ESC}[0m`;

const ANSI = {
  accent: '36',
  dim: '90',
  ok: '32',
  warn: '33',
  bad: '31',
  bold: '1',
} as const;

const useColor = process.stdout.isTTY === true && process.env.NO_COLOR === undefined;

const paint = (code: string, text: string): string => (useColor ? `${ESC}[${code}m${text}${RESET}` : text);

export const ui = {
  accent: (text: string): string => paint(ANSI.accent, text),
  dim: (text: string): string => paint(ANSI.dim, text),
  ok: (text: string): string => paint(ANSI.ok, text),
  warn: (text: string): string => paint(ANSI.warn, text),
  bad: (text: string): string => paint(ANSI.bad, text),
  bold: (text: string): string => paint(ANSI.bold, text),
  say: (text = ''): void => {
    process.stdout.write(`${text}\n`);
  },
};
