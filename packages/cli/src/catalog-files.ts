import { ASSEMBLE, type Assemble, PENDING_MARKER, TEMPLATE_VALUE_PATTERN } from './constants.ts';
import { formatJson } from './core.ts';

export const PART = { template: 'template', ...ASSEMBLE } as const;
export type Part = (typeof PART)[keyof typeof PART];

type Comment = { open: string; close: string };

// The three comment forms the slot markers accept, so a fill block is valid wherever its skeleton is.
const SLASH: Comment = { open: '//', close: '' };
const HASH: Comment = { open: '#', close: '' };
const ANGLE: Comment = { open: '<!--', close: ' -->' };

const SLASH_EXTENSIONS = ['ts', 'tsx', 'mts', 'cts', 'js', 'jsx', 'mjs', 'cjs', 'scss', 'jsonc'];
const ANGLE_EXTENSIONS = ['md', 'mdx', 'html', 'astro', 'svelte', 'vue', 'xml'];

const extensionOf = (path: string): string => {
  const name = path.split('/').at(-1) ?? path;
  const dot = name.lastIndexOf('.');
  return dot <= 0 ? '' : name.slice(dot + 1).toLowerCase();
};

export function commentFor(path: string): Comment {
  const extension = extensionOf(path);
  if (SLASH_EXTENSIONS.includes(extension)) return SLASH;
  if (ANGLE_EXTENSIONS.includes(extension)) return ANGLE;
  return HASH;
}

const commented = (path: string, text: string): string => {
  const { open, close } = commentFor(path);
  return `${open} ${text}${close}`;
};

// Every skeleton carries the marker, so the catalog test fails until a person or Claude Code writes the real content.
export function skeletonFor(part: Part, path: string, slots: string[] = []): string {
  const todo = `${PENDING_MARKER}: write ${path}`;
  switch (part) {
    case PART.template:
      if (extensionOf(path) === 'json') return formatJson({ [PENDING_MARKER]: todo });
      if (extensionOf(path) === 'md') return `${todo}\n`;
      return `${commented(path, todo)}\n`;
    case PART.markdown:
      return `${PENDING_MARKER}: write this section of ${path}\n`;
    case PART.json:
      return formatJson({ [PENDING_MARKER]: `the keys this module adds to ${path}` });
    case PART.lines:
      return `${commented(path, `${PENDING_MARKER}: the lines this module adds to ${path}`)}\n`;
    case PART.slots:
      return slots
        .flatMap((slot) => [
          commented(path, `canon:fill ${slot}`),
          commented(path, `${PENDING_MARKER}: what this module puts in "${slot}"`),
        ])
        .map((line) => `${line}\n`)
        .join('');
  }
}

const BLOCK_EXTENSION: Record<Assemble, string> = { markdown: 'md', json: 'json', lines: 'txt', slots: 'txt' };
const TEMPLATE_EXTENSION = 'tpl';

// `src/setup.ts` → `setup.ts.tpl` or `setup.txt`; a taken name gets the module's suffix, then a number.
export function partName(part: Part, path: string, taken: string[], suffix: string): string {
  const file = (path.split('/').at(-1) ?? path).replace(/^\./, '');
  const stem = file.includes('.') ? file.slice(0, file.lastIndexOf('.')) : file;
  const build = (base: string): string =>
    part === PART.template ? `${base}.${TEMPLATE_EXTENSION}` : `${base}.${BLOCK_EXTENSION[part]}`;
  const first = build(part === PART.template ? file : stem);
  if (!taken.includes(first)) return first;
  const named = build(`${part === PART.template ? file : stem}-${suffix}`);
  if (!taken.includes(named)) return named;
  for (let index = 2; ; index++) {
    const numbered = build(`${part === PART.template ? file : stem}-${suffix}-${index}`);
    if (!taken.includes(numbered)) return numbered;
  }
}

// `@prisma/adapter-pg` → `prismaAdapterPgVersion`: the name templates ask for as `{{prismaAdapterPgVersion}}`.
export function templateValueFor(name: string): string {
  const words = name
    .replace(/^@/, '')
    .split(/[/.\-_]+/)
    .filter(Boolean);
  return `${words.map((word, index) => (index === 0 ? word : `${word[0]?.toUpperCase()}${word.slice(1)}`)).join('')}Version`;
}

const inlineList = (values: string[]): string => `[${values.map((value) => JSON.stringify(value)).join(', ')}]`;

// A dependency nothing imports yet: Knip would call it unused until the first import, which is the project's job.
// Written the way the catalog's blocks are (objects open, lists inline), so Biome leaves it as it is.
export function dependencyBlock(packages: Record<string, string>): string {
  const entries = Object.entries(packages).map(([name, value]) => `    ${JSON.stringify(name)}: "{{${value}}}"`);
  return [
    '{',
    '  "dependencies": {',
    entries.join(',\n'),
    '  },',
    '  "knip": {',
    `    "ignoreDependencies": ${inlineList(Object.keys(packages))}`,
    '  }',
    '}',
    '',
  ].join('\n');
}

type Versioned = {
  packages: Record<string, { templateValue?: string }>;
  tools?: Record<string, { templateValue?: string }>;
};

// Every `{{value}}` versions.json already answers, with the name that answers it.
export function usedTemplateValues(manifest: Versioned): Map<string, string> {
  const used = new Map<string, string>();
  for (const [name, entry] of [...Object.entries(manifest.packages), ...Object.entries(manifest.tools ?? {})]) {
    if (entry.templateValue !== undefined) used.set(entry.templateValue, name);
  }
  return used;
}

export type TemplateValueProblem = { kind: 'shape' } | { kind: 'taken'; by: string };

// Two names answering one `{{value}}` would make a template read whichever was loaded last.
export function templateValueProblem(
  value: string,
  used: Map<string, string>,
  claimed: string[] = [],
): TemplateValueProblem | undefined {
  if (!TEMPLATE_VALUE_PATTERN.test(value)) return { kind: 'shape' };
  const by = used.get(value);
  if (by !== undefined) return { kind: 'taken', by };
  if (claimed.includes(value)) return { kind: 'taken', by: value };
  return undefined;
}
