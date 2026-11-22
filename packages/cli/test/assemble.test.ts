import { strict as assert } from 'node:assert';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { capabilitiesFor, withAutoModules } from '../src/catalog.ts';
import { buildPlan } from '../src/commands.ts';
import { CanonError, deepFill, deepMerge, parseJsonc } from '../src/core.ts';
import { loadModules, resolveSelection } from '../src/modules.ts';
import { fixtureRoot } from './fixtures.ts';

type Fixture = { manifest: Record<string, unknown>; blocks?: Record<string, string> };

function repo(modules: Record<string, Fixture>): string {
  const root = fixtureRoot(Object.fromEntries(Object.entries(modules).map(([id, { manifest }]) => [id, manifest])), []);
  for (const [id, { blocks = {} }] of Object.entries(modules)) {
    mkdirSync(join(root, 'modules', id, 'blocks'), { recursive: true });
    for (const [name, text] of Object.entries(blocks)) writeFileSync(join(root, 'modules', id, 'blocks', name), text);
  }
  return root;
}

const plan = (root: string, ids: string[], capabilities: string[] = []): ReturnType<typeof buildPlan> =>
  buildPlan(resolveSelection(ids, loadModules(root)), {}, new Set(capabilities));

const file = (path: string, blocks: unknown[], extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  path,
  blocks,
  mode: 'managed',
  ...extra,
});

test('a block with requires enters only when the project meets the capability', () => {
  const root = repo({
    rules: {
      manifest: { files: [file('AGENTS.md', ['always.md', { name: 'ui.md', requires: ['ui'] }])] },
      blocks: { 'always.md': 'always', 'ui.md': 'ui only' },
    },
  });

  const without = plan(root, ['rules'])[0]?.content ?? '';
  const withUi = plan(root, ['rules'], ['ui'])[0]?.content ?? '';

  assert.match(without, /always/);
  assert.doesNotMatch(without, /ui only/);
  assert.match(withUi, /ui only/);
});

test('markdown keeps the canon:block markers and strips the number from the id', () => {
  const root = repo({
    rules: { manifest: { files: [file('AGENTS.md', ['10-one.md'])] }, blocks: { '10-one.md': 'text\n' } },
  });

  assert.equal(plan(root, ['rules'])[0]?.content, '<!-- canon:block:one -->\ntext\n<!-- /canon:block:one -->\n');
});

test('json: two modules contribute to the same file and are deep-merged', () => {
  const mcp = (id: string, server: string): Fixture => ({
    manifest: { files: [file('.mcp.json', [`${id}.json`], { assemble: 'json' })] },
    blocks: { [`${id}.json`]: JSON.stringify({ mcpServers: { [server]: { command: server } } }) },
  });
  const root = repo({ 'mcp-a': mcp('mcp-a', 'a'), 'mcp-b': mcp('mcp-b', 'b') });

  const [entry] = plan(root, ['mcp-a', 'mcp-b']);

  assert.deepEqual(JSON.parse(entry?.content ?? ''), { mcpServers: { a: { command: 'a' }, b: { command: 'b' } } });
  assert.equal(entry?.module, 'mcp-a + mcp-b', 'canon why explains everyone who contributed');
});

test('lines: concatenates the lines of each contribution', () => {
  const lines = (id: string, text: string): Fixture => ({
    manifest: { files: [file('.gitignore', [`${id}.txt`], { assemble: 'lines' })] },
    blocks: { [`${id}.txt`]: text },
  });
  const root = repo({ base: lines('base', 'node_modules/\n'), graph: lines('graph', '.codegraph/\n') });

  assert.equal(plan(root, ['base', 'graph'])[0]?.content, 'node_modules/\n.codegraph/\n');
});

test('if no block meets its requires, the file is not generated', () => {
  const root = repo({
    mcp: {
      manifest: { files: [file('.mcp.json', [{ name: 'x.json', requires: ['mcp:x'] }], { assemble: 'json' })] },
      blocks: { 'x.json': '{}' },
    },
  });

  assert.deepEqual(plan(root, ['mcp']), []);
});

test('sameAs copies the content of the other file, and is not generated if the original was not', () => {
  const mirror = { path: 'CLAUDE.md', sameAs: 'AGENTS.md', mode: 'managed' };
  const root = repo({
    rules: {
      manifest: { files: [file('AGENTS.md', [{ name: 'a.md', requires: ['ui'] }]), mirror] },
      blocks: { 'a.md': 'rule' },
    },
  });

  const [agents, claude] = plan(root, ['rules'], ['ui']);
  assert.equal(claude?.path, 'CLAUDE.md');
  assert.equal(claude?.content, agents?.content);

  assert.deepEqual(plan(root, ['rules']), []);
});

test('contributions add up only when assemble and mode match; anything else is still FILE_DOUBLE_OWNER', () => {
  const contributor = (extra: Record<string, unknown> = {}): Fixture => ({
    manifest: { files: [file('x', ['a.json'], extra)] },
    blocks: { 'a.json': '{}' },
  });
  const owners = (root: string): unknown => resolveSelection(['one', 'two'], loadModules(root));

  assert.doesNotThrow(() =>
    owners(repo({ one: contributor({ assemble: 'json' }), two: contributor({ assemble: 'json' }) })),
  );

  const otherAssemble = repo({ one: contributor({ assemble: 'json' }), two: contributor({ assemble: 'lines' }) });
  assert.throws(() => owners(otherAssemble), { code: 'FILE_DOUBLE_OWNER' });

  const otherMode = repo({ one: contributor(), two: contributor({ mode: 'seeded' }) });
  assert.throws(() => owners(otherMode), { code: 'FILE_DOUBLE_OWNER' });

  const template = repo({
    one: contributor(),
    two: { manifest: { files: [{ path: 'x', template: 'x.tpl', mode: 'managed' }] } },
  });
  assert.throws(() => owners(template), { code: 'FILE_DOUBLE_OWNER' });
});

test('two entries for one path are a clash only when both apply to the project', () => {
  const entry = (template: string, requires: string[]): Record<string, unknown> => ({
    path: 'playwright.config.ts',
    template,
    mode: 'seeded',
    requires,
  });
  const root = repo({
    angular: { manifest: { provides: ['framework:angular'] } },
    react: { manifest: { provides: ['framework:react'] } },
    next: { manifest: { provides: ['framework:next', 'framework:react'] } },
    e2e: {
      manifest: {
        files: [entry('a.tpl', ['framework:angular']), entry('r.tpl', ['framework:react'])],
      },
    },
    unscoped: { manifest: { files: [{ path: 'playwright.config.ts', template: 'u.tpl', mode: 'seeded' }] } },
  });
  const pick = (ids: string[]): unknown => resolveSelection(ids, loadModules(root));

  assert.doesNotThrow(() => pick(['angular', 'e2e']));
  assert.doesNotThrow(() => pick(['react', 'e2e']));
  assert.doesNotThrow(() => pick(['next', 'e2e']));
  assert.doesNotThrow(() => pick(['e2e']), 'neither entry applies, so nothing is claimed');
  assert.throws(() => pick(['angular', 'react', 'e2e']), { code: 'FILE_DOUBLE_OWNER' });
  assert.throws(() => pick(['angular', 'e2e', 'unscoped']), { code: 'FILE_DOUBLE_OWNER' });
  assert.doesNotThrow(() => pick(['e2e', 'unscoped']));
});

test('unless keeps two entries apart, and scaffold counts as a capability', () => {
  const entry = (template: string, condition: Record<string, unknown>): Record<string, unknown> => ({
    path: 'src/index.ts',
    template,
    mode: 'seeded',
    ...condition,
  });
  const root = repo({
    plain: { manifest: { files: [entry('p.tpl', { unless: ['scaffold'] })] } },
    other: { manifest: { files: [entry('o.tpl', { requires: ['scaffold'] })] } },
    always: { manifest: { files: [entry('a.tpl', {})] } },
    framework: { manifest: { kind: 'foundation', scaffold: { run: ['true'] } } },
  });
  const pick = (ids: string[]): unknown => resolveSelection(ids, loadModules(root));

  assert.doesNotThrow(() => pick(['plain', 'other']));
  assert.doesNotThrow(() => pick(['plain', 'other', 'framework']));
  assert.doesNotThrow(() => pick(['other', 'always']), 'without a scaffold, `other` does not apply');
  assert.throws(() => pick(['other', 'always', 'framework']), { code: 'FILE_DOUBLE_OWNER' });
  assert.throws(() => pick(['plain', 'always']), { code: 'FILE_DOUBLE_OWNER' });
});

test('sameAs to a file nobody declares is rejected on resolve', () => {
  const root = repo({ rules: { manifest: { files: [{ path: 'CLAUDE.md', sameAs: 'AGENTS.md', mode: 'managed' }] } } });

  assert.throws(() => resolveSelection(['rules'], loadModules(root)), { code: 'SAMEAS_INVALID' });
});

test('a file declares exactly one of template, blocks or sameAs, and assemble only with blocks', () => {
  const declare = (entry: Record<string, unknown>): string => repo({ m: { manifest: { files: [entry] } } });

  assert.throws(
    () => loadModules(declare({ path: 'x', template: 'x.tpl', blocks: ['a.md'], mode: 'managed' })),
    /exactly one/,
  );
  assert.throws(
    () => loadModules(declare({ path: 'x', template: 'x.tpl', assemble: 'json', mode: 'managed' })),
    /only goes with "blocks"/,
  );
  assert.throws(() => loadModules(declare(file('x', ['a.md'], { assemble: 'xml' }))), /assemble must be one of/);
});

test('withAutoModules adds the auto modules that meet their requires, and those depending on another auto module', () => {
  const auto = (requires: string[], provides: string[] = []): Fixture => ({
    manifest: { auto: true, requires, provides },
  });
  const root = repo({
    web: { manifest: { provides: ['ui'] } },
    'guard-prod': auto(['rigor:production'], ['guards']),
    'needs-guard': auto(['guards']),
    'needs-ui': auto(['ui']),
    'needs-api': auto(['api']),
  });
  const catalog = loadModules(root);

  assert.deepEqual(withAutoModules(['web'], catalog, 'experiment').sort(), ['needs-ui', 'web']);
  assert.deepEqual(withAutoModules(['web'], catalog, 'production').sort(), [
    'guard-prod',
    'needs-guard',
    'needs-ui',
    'web',
  ]);
});

test('capabilitiesFor adds what modules provide plus the rigor', () => {
  const web = loadModules(repo({ web: { manifest: { provides: ['ui'] } } })).get('web');
  const modules = web === undefined ? [] : [web];

  assert.deepEqual([...capabilitiesFor(modules, 'production')].sort(), ['rigor:production', 'ui']);
  assert.deepEqual([...capabilitiesFor(modules, undefined)], ['ui']);
});

test('deepMerge: objects merge, arrays add up without repeats, any other value the second one wins', () => {
  assert.deepEqual(deepMerge({ a: { x: 1 }, list: [1, 2], n: 1 }, { a: { y: 2 }, list: [2, 3], n: 2 }), {
    a: { x: 1, y: 2 },
    list: [1, 2, 3],
    n: 2,
  });
});

test('deepMerge: array entries that are objects are compared by content', () => {
  const merged = deepMerge({ refs: [{ path: './a' }] }, { refs: [{ path: './a' }, { path: './b' }] });

  assert.deepEqual(merged, { refs: [{ path: './a' }, { path: './b' }] });
});

test('deepMerge: null deletes the key, at any depth, and never appears in the result', () => {
  assert.deepEqual(deepMerge({ a: 1, b: { c: 2, d: 3 } }, { a: null, b: { c: null } }), { b: { d: 3 } });
  assert.deepEqual(deepMerge({}, { x: { y: null, z: 1 } }), { x: { z: 1 } });
});

test('deepFill: what is already there wins and only the missing keys are added', () => {
  assert.deepEqual(deepFill({ dev: { ts: '6.0', vitest: '4' } }, { dev: { ts: '7.0', knip: '6' }, extra: 1 }), {
    dev: { ts: '6.0', vitest: '4', knip: '6' },
    extra: 1,
  });
  assert.deepEqual(deepFill({ list: [1] }, { list: [2] }), { list: [1] }, 'an existing array is not touched');
  assert.deepEqual(deepFill({}, { a: null, b: { c: null } }), { b: {} }, 'null adds nothing');
});

const planOn = (
  root: string,
  ids: string[],
  existing: Record<string, string>,
  capabilities: string[] = [],
): ReturnType<typeof buildPlan> =>
  buildPlan(resolveSelection(ids, loadModules(root)), {}, new Set(capabilities), (path) => existing[path]);

const jsonModule = (
  id: string,
  path: string,
  body: unknown,
  block: Record<string, unknown> = {},
  extra: Record<string, unknown> = {},
): Fixture => ({
  manifest: { ...extra, files: [file(path, [{ name: `${id}.json`, ...block }], { assemble: 'json' })] },
  blocks: { [`${id}.json`]: JSON.stringify(body) },
});

test('parseJsonc reads comments and keeps // inside strings', () => {
  const text = '/* header */\n{\n  // note\n  "url": "https://x.dev/a", /* inline */ "n": 1\n}\n';

  assert.deepEqual(parseJsonc(text), { url: 'https://x.dev/a', n: 1 });
  assert.throws(() => parseJsonc('{ nope'), SyntaxError);
});

test('json builds on top of the file the scaffolder already wrote, comments included', () => {
  const root = repo({ core: jsonModule('core', 'tsconfig.json', { compilerOptions: { strict: true } }) });
  const scaffolded = '/* generated */\n{ "compilerOptions": { "target": "ES2022" }, "files": [] }\n';

  const [entry] = planOn(root, ['core'], { 'tsconfig.json': scaffolded });

  assert.deepEqual(JSON.parse(entry?.content ?? ''), {
    compilerOptions: { target: 'ES2022', strict: true },
    files: [],
  });
  assert.equal(entry?.assemble, 'json', 'apply needs to know the file was assembled from JSON');
});

test('a block with keepExisting only fills in what the scaffolder did not write', () => {
  const root = repo({
    core: jsonModule(
      'core',
      'package.json',
      { devDependencies: { typescript: '7.0.2', knip: '6' } },
      { keepExisting: true },
    ),
  });
  const scaffolded = '{ "devDependencies": { "typescript": "~6.0.2" } }';

  const [entry] = planOn(root, ['core'], { 'package.json': scaffolded });

  assert.deepEqual(JSON.parse(entry?.content ?? ''), { devDependencies: { typescript: '~6.0.2', knip: '6' } });
});

test('without a scaffolded file a keepExisting block is written whole', () => {
  const root = repo({
    core: jsonModule('core', 'package.json', { devDependencies: { typescript: '7.0.2' } }, { keepExisting: true }),
  });

  assert.deepEqual(JSON.parse(plan(root, ['core'])[0]?.content ?? ''), { devDependencies: { typescript: '7.0.2' } });
});

test('a foundation module overrides a core one, whatever the order they were chosen in', () => {
  const root = repo({
    core: jsonModule('core', 'package.json', { scripts: { test: 'node --test' } }, {}, { kind: 'core' }),
    framework: jsonModule('framework', 'package.json', { scripts: { test: 'ng test' } }, {}, { kind: 'foundation' }),
  });

  const [entry] = plan(root, ['framework', 'core']);

  assert.deepEqual(JSON.parse(entry?.content ?? ''), { scripts: { test: 'ng test' } });
});

test('lines start from the scaffolder lines and never repeat one', () => {
  const root = repo({
    core: {
      manifest: { files: [file('.gitignore', ['core.txt'], { assemble: 'lines', mode: 'merged' })] },
      blocks: { 'core.txt': 'node_modules/\n.env\n' },
    },
  });

  const [entry] = planOn(root, ['core'], { '.gitignore': '# scaffold\n/dist\nnode_modules/\n' });

  assert.equal(entry?.content, '# scaffold\n/dist\nnode_modules/\n.env\n');
});

test('markdown ignores what the scaffolder wrote: canon owns those files', () => {
  const root = repo({
    rules: { manifest: { files: [file('AGENTS.md', ['a.md'])] }, blocks: { 'a.md': 'rule' } },
  });

  const [entry] = planOn(root, ['rules'], { 'AGENTS.md': 'scaffolder text' });

  assert.doesNotMatch(entry?.content ?? '', /scaffolder text/);
});

test('unless keeps a block or a whole file out when the capability is present', () => {
  const root = repo({
    core: {
      manifest: {
        files: [
          file('AGENTS.md', ['always.md', { name: 'node-only.md', unless: ['scaffold'] }]),
          { path: 'src/index.ts', template: 'index.tpl', mode: 'seeded', unless: ['scaffold'] },
        ],
      },
      blocks: { 'always.md': 'always', 'node-only.md': 'node only' },
    },
  });
  mkdirSync(join(root, 'modules', 'core', 'files'), { recursive: true });
  writeFileSync(join(root, 'modules', 'core', 'files', 'index.tpl'), 'export {};\n');

  const bare = plan(root, ['core']);
  const scaffolded = plan(root, ['core'], ['scaffold']);

  assert.deepEqual(bare.map((entry) => entry.path).sort(), ['AGENTS.md', 'src/index.ts']);
  assert.match(bare[0]?.content ?? '', /node only/);
  assert.deepEqual(
    scaffolded.map((entry) => entry.path),
    ['AGENTS.md'],
  );
  assert.doesNotMatch(scaffolded[0]?.content ?? '', /node only/);
});

test('a scaffolded file that is not valid JSON stops the build with a clear error', () => {
  const root = repo({ core: jsonModule('core', 'package.json', {}) });

  assert.throws(
    () => planOn(root, ['core'], { 'package.json': '{ nope' }),
    (error) => error instanceof CanonError && error.code === 'FILE_INVALID_JSON' && /package\.json/.test(error.message),
  );
});

test('the manifest rejects unless that is not a list and keepExisting outside a JSON file', () => {
  const invalid = (manifest: Record<string, unknown>): void => {
    assert.throws(
      () => loadModules(repo({ bad: { manifest } })),
      (error) => error instanceof CanonError && error.code === 'MODULE_INVALID',
    );
  };

  invalid({ files: [{ path: 'a.md', template: 'a.tpl', mode: 'seeded', unless: 'scaffold' }] });
  invalid({ files: [file('AGENTS.md', [{ name: 'a.md', unless: 'scaffold' }])] });
  invalid({ files: [file('AGENTS.md', [{ name: 'a.md', keepExisting: true }])] });
  invalid({ files: [file('a.json', [{ name: 'a.json', keepExisting: 'yes' }], { assemble: 'json' })] });
});

test('a block or template that names a path outside its module is refused, not read', () => {
  const root = repo({
    rules: { manifest: { files: [file('AGENTS.md', ['../../../versions.json'])] }, blocks: {} },
  });

  assert.throws(
    () => plan(root, ['rules']),
    (error) => error instanceof CanonError && error.code === 'PATH_ESCAPE',
  );
});
