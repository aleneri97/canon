import { strict as assert } from 'node:assert';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { buildPlan } from '../src/commands.ts';
import { CanonError } from '../src/core.ts';
import { loadModules, resolveSelection } from '../src/modules.ts';
import { fillSlots } from '../src/slots.ts';
import { fixtureRoot } from './fixtures.ts';

const SKELETON = `import { a } from 'a';
// canon:slot imports

const app = start();
function run() {
  // canon:slot setup
}
`;

const fill = (module: string, body: string): { module: string; block: string; body: string } => ({
  module,
  block: `${module}.txt`,
  body,
});

const failsWith = (run: () => unknown, code: string): void =>
  assert.throws(run, (error) => error instanceof CanonError && error.code === code);

test('a filled line takes the indentation of its slot', () => {
  const text = fillSlots(SKELETON, [fill('m', '// canon:fill setup\nx();\nif (y) {\n  z();\n}\n')], 'main.ts');

  assert.ok(text.includes('function run() {\n  x();\n  if (y) {\n    z();\n  }\n}'));
});

test('an empty slot disappears, marker line included', () => {
  const text = fillSlots(SKELETON, [], 'main.ts');

  assert.doesNotMatch(text, /canon:slot/);
  assert.equal(text, "import { a } from 'a';\n\nconst app = start();\nfunction run() {\n}\n");
});

test('two blocks that close with the same line both keep it', () => {
  const one = fill('one', '// canon:fill setup\nlisten(() => {\n  one();\n});\n');
  const two = fill('two', '// canon:fill setup\nlisten(() => {\n  two();\n});\n');

  const text = fillSlots(SKELETON, [one, two], 'main.ts');

  assert.equal(text.match(/^ {2}\}\);$/gm)?.length, 2, 'lines would have dropped the second closer');
});

test('one block fills several slots and the order is the one given', () => {
  const one = fill('one', '// canon:fill imports\nimport { one } from "one";\n// canon:fill setup\none();\n');
  const two = fill('two', '# canon:fill setup\ntwo();\n');

  const text = fillSlots(SKELETON, [one, two], 'main.ts');

  assert.match(text, /import \{ one \} from "one";/);
  assert.ok(text.indexOf('one();') < text.indexOf('two();'));
});

test('a slot the skeleton does not have is SLOT_UNKNOWN', () => {
  failsWith(() => fillSlots(SKELETON, [fill('m', '// canon:fill nowhere\nx();\n')], 'main.ts'), 'SLOT_UNKNOWN');
});

test('text before the first fill line, and a slot declared twice, are SLOT_INVALID', () => {
  failsWith(() => fillSlots(SKELETON, [fill('m', 'stray();\n// canon:fill setup\nx();\n')], 'main.ts'), 'SLOT_INVALID');
  failsWith(() => fillSlots('// canon:slot a\n// canon:slot a\n', [], 'main.ts'), 'SLOT_INVALID');
});

type Fixture = { manifest: Record<string, unknown>; blocks?: Record<string, string>; files?: Record<string, string> };

function repo(modules: Record<string, Fixture>): string {
  const root = fixtureRoot(Object.fromEntries(Object.entries(modules).map(([id, { manifest }]) => [id, manifest])), []);
  for (const [id, { blocks = {}, files = {} }] of Object.entries(modules)) {
    for (const [folder, entries] of [
      ['blocks', blocks],
      ['files', files],
    ] as const) {
      mkdirSync(join(root, 'modules', id, folder), { recursive: true });
      for (const [name, text] of Object.entries(entries)) writeFileSync(join(root, 'modules', id, folder, name), text);
    }
  }
  return root;
}

const plan = (root: string, ids: string[], capabilities: string[] = []): ReturnType<typeof buildPlan> =>
  buildPlan(resolveSelection(ids, loadModules(root)), {}, new Set(capabilities));

const owner = (): Fixture => ({
  manifest: { kind: 'foundation', files: [{ path: 'main.ts', template: 'main.tpl', mode: 'seeded' }] },
  files: { 'main.tpl': SKELETON },
});

const filler = (id: string, extra: Record<string, unknown> = {}): Fixture => ({
  manifest: {
    files: [{ path: 'main.ts', blocks: [{ name: 'main.txt', ...extra }], assemble: 'slots', mode: 'seeded' }],
  },
  blocks: { 'main.txt': `// canon:fill setup\n${id}();\n` },
});

test('a template and several slot fillers are one file, in kind then id order whatever the selection order', () => {
  const root = repo({ base: owner(), zeta: filler('zeta'), alpha: filler('alpha') });

  const [entry] = plan(root, ['zeta', 'alpha', 'base']);

  assert.ok((entry?.content ?? '').indexOf('alpha();') < (entry?.content ?? '').indexOf('zeta();'));
  assert.equal(entry?.module, 'base + alpha + zeta');
  assert.equal(entry?.mode, 'seeded');
});

test('a filler whose block does not meet its requires leaves the slot empty', () => {
  const root = repo({ base: owner(), ui: filler('ui', { requires: ['ui'] }) });

  assert.doesNotMatch(plan(root, ['base', 'ui'])[0]?.content ?? '', /ui\(\)/);
  assert.match(plan(root, ['base', 'ui'], ['ui'])[0]?.content ?? '', /ui\(\)/);
});

test('a skeleton nobody fills is written with its slots gone', () => {
  const root = repo({ base: owner() });

  assert.equal(
    plan(root, ['base'])[0]?.content,
    "import { a } from 'a';\n\nconst app = start();\nfunction run() {\n}\n",
  );
});

test('a filler whose own entry does not apply leaves the skeleton as if nobody filled it', () => {
  const ui = filler('ui');
  const entry = (ui.manifest.files as Record<string, unknown>[])[0] ?? {};
  const root = repo({ base: owner(), ui: { ...ui, manifest: { files: [{ ...entry, requires: ['ui'] }] } } });

  assert.doesNotMatch(plan(root, ['base', 'ui'])[0]?.content ?? '', /canon:slot|ui\(\)/);
  assert.match(plan(root, ['base', 'ui'], ['ui'])[0]?.content ?? '', /ui\(\)/);
});

test('fillers without the module that owns the skeleton are SLOT_NO_TEMPLATE', () => {
  const root = repo({ base: owner(), one: filler('one') });

  failsWith(() => plan(root, ['one']), 'SLOT_NO_TEMPLATE');
});

test('two templates for one path stay FILE_DOUBLE_OWNER, and fillers in another mode too', () => {
  const twin = owner();
  const root = repo({
    base: owner(),
    twin,
    one: {
      ...filler('one'),
      manifest: { files: [{ path: 'main.ts', blocks: ['main.txt'], assemble: 'slots', mode: 'managed' }] },
    },
  });

  failsWith(() => plan(root, ['base', 'twin']), 'FILE_DOUBLE_OWNER');
  failsWith(() => plan(root, ['base', 'one']), 'FILE_DOUBLE_OWNER');
});

test('a section keeps the blank lines inside it and loses the ones around it', () => {
  const text = fillSlots('// canon:slot a\nend\n', [fill('m', '// canon:fill a\n\none();\n\ntwo();\n\n')], 'f.ts');

  assert.equal(text, 'one();\n\ntwo();\nend\n');
});
