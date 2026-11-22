import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ENCODING, ENGINE_DIR, ENGINE_ENTRIES } from './constants.ts';
import { hashContent } from './core.ts';

// The engine digest counts what `create` runs, declaration by declaration: an added constant, message or function
// that `create` never reaches does not move a matrix case. It reads canon's own sources, which Biome formats, so a
// declaration starts at column 0 and an object's keys sit two spaces in. Anything it cannot place counts always.

const DECLARATION = /^(?:export\s+)?(?:async\s+)?(const|let|function|class|type|interface)\s+([A-Za-z_$][\w$]*)/;
const ERASED = new Set(['type', 'interface']);
const SIBLING_IMPORT = /^import\s+(type\s+)?\{([^}]*)\}\s*from\s*'\.\/([^']+\.ts)'/s;
const OTHER_IMPORT = /^import\s/;
const SEGMENT_START = /^[^\s/})\]`*]/;
const COMMENT_LINE = /^\/\//;
const OBJECT_OPENING = /=\s*\{$/;
const KEY_LINE = /^ {2}(?:'([^']+)'|"([^"]+)"|([A-Za-z_$][\w$]*))\??(?:\s*:|\s*\(|,$)/;
const IDENTIFIER = /[A-Za-z_$][\w$]*/g;
const WHOLE = '';

type Declaration = { text: string; keys?: Map<string, string> };
type Source = {
  declarations: Map<string, Declaration>;
  imports: Map<string, { file: string; name: string }>;
  always: string[];
};

function membersOf(lines: string[]): Map<string, string> | undefined {
  if (!OBJECT_OPENING.test(lines[0] ?? '')) return undefined;
  const keys = new Map<string, string[]>();
  let current: string | undefined;
  for (const line of lines.slice(1, -1)) {
    const match = KEY_LINE.exec(line);
    if (match !== null) current = match[1] ?? match[2] ?? match[3];
    if (current === undefined) return undefined;
    keys.set(current, [...(keys.get(current) ?? []), line]);
  }
  return new Map([...keys].map(([key, body]) => [key, body.join('\n')]));
}

function parse(text: string): Source {
  const declarations = new Map<string, Declaration>();
  const imports = new Map<string, { file: string; name: string }>();
  const always: string[] = [];
  const segments: string[][] = [];
  for (const line of text.split('\n')) {
    if (COMMENT_LINE.test(line)) continue;
    if (SEGMENT_START.test(line) || segments.length === 0) segments.push([line]);
    else segments.at(-1)?.push(line);
  }
  for (const lines of segments) {
    const joined = lines.join('\n');
    const sibling = SIBLING_IMPORT.exec(joined);
    if (sibling !== null) {
      if (sibling[1] !== undefined) continue;
      for (const part of (sibling[2] ?? '').split(',')) {
        const [name, local] = part
          .replace(/^\s*type\s+/, '')
          .trim()
          .split(/\s+as\s+/);
        if (name !== undefined && name !== '' && !part.trim().startsWith('type ')) {
          imports.set(local ?? name, { file: sibling[3] ?? '', name });
        }
      }
      continue;
    }
    if (OTHER_IMPORT.test(joined)) continue;
    const declared = DECLARATION.exec(joined);
    if (declared === null) {
      if (joined.trim() !== '') always.push(joined);
      continue;
    }
    if (ERASED.has(declared[1] ?? '')) continue;
    const keys = membersOf(lines);
    declarations.set(declared[2] ?? '', keys === undefined ? { text: joined } : { text: joined, keys });
  }
  return { declarations, imports, always };
}

// What a piece of code asks for by name: a bare name wants all of it, `name.key` and `const { key } = name` only that key.
function wantedBy(text: string, name: string): Set<string> {
  const wanted = new Set<string>();
  const escaped = name.replace(/\$/g, '\\$');
  const destructuring = new RegExp(`\\{([^{}]*)\\}\\s*=\\s*${escaped}(?![\\w$.])`, 'g');
  const rest = text.replace(destructuring, (_whole, pattern: string) => {
    for (const part of pattern.split(',')) {
      const key = part.trim().split(/\s*[:=]\s*/)[0] ?? '';
      if (key.startsWith('...')) wanted.add(WHOLE);
      else if (key !== '') wanted.add(key);
    }
    return '';
  });
  // Not after a single dot (`other.name` is another object's property), but after a spread (`...name`) it is a use.
  const pattern = `(?<![\\w$])(?<![^.]\\.)${escaped}(?![\\w$])(\\.[A-Za-z_$][\\w$]*)?`;
  for (const use of rest.matchAll(new RegExp(pattern, 'g'))) wanted.add(use[1] === undefined ? WHOLE : use[1].slice(1));
  return wanted;
}

// Every declaration `create` reaches, as `file:name` or `file:name.key`, with its source text.
export function engineParts(canonRoot: string): Map<string, string> {
  const dir = join(canonRoot, ENGINE_DIR);
  const sources = new Map<string, Source | undefined>();
  const sourceOf = (file: string): Source | undefined => {
    if (!sources.has(file)) {
      const path = join(dir, file);
      sources.set(file, existsSync(path) ? parse(readFileSync(path, ENCODING)) : undefined);
    }
    return sources.get(file);
  };
  const parts = new Map<string, string>();
  const queue: { file: string; name: string; key: string }[] = Object.entries(ENGINE_ENTRIES).flatMap(([file, names]) =>
    names.map((name) => ({ file, name, key: WHOLE })),
  );

  const follow = (file: string, text: string): void => {
    const source = sourceOf(file);
    if (source === undefined) return;
    const names = new Set(text.match(IDENTIFIER) ?? []);
    for (const name of names) {
      const target = source.declarations.has(name) ? { file, name } : source.imports.get(name);
      if (target === undefined) continue;
      for (const key of wantedBy(text, name)) queue.push({ ...target, key });
    }
  };

  for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
    const { file, name, key } = next;
    const source = sourceOf(file);
    if (source === undefined) continue;
    if (!parts.has(`${file}:`)) {
      parts.set(`${file}:`, source.always.join('\n'));
      for (const statement of source.always) follow(file, statement);
    }
    const declaration = source.declarations.get(name);
    const reexported = source.imports.get(name);
    if (declaration === undefined && reexported !== undefined) {
      queue.push({ ...reexported, key });
      continue;
    }
    if (declaration === undefined) {
      // A name that is not where it was expected: count the whole file rather than guess.
      const whole = `${file}:*`;
      if (!parts.has(whole)) parts.set(whole, readFileSync(join(dir, file), ENCODING));
      continue;
    }
    const member = key === WHOLE ? undefined : declaration.keys?.get(key);
    const id = member === undefined ? `${file}:${name}` : `${file}:${name}.${key}`;
    if (parts.has(id) || parts.has(`${file}:${name}`)) continue;
    const text = member ?? declaration.text;
    parts.set(id, text);
    follow(file, text);
  }
  return parts;
}

// The code that turns modules into a project: a change to what `create` runs can change any case.
export function engineDigest(canonRoot: string): string {
  const parts = engineParts(canonRoot);
  return hashContent(
    [...parts.keys()]
      .sort()
      .map((id) => `${id}\n${parts.get(id)}`)
      .join('\n'),
  );
}
