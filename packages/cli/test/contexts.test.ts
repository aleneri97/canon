import { strict as assert } from 'node:assert';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { capabilitiesFor } from '../src/catalog.ts';
import { buildPlan, selectionFromModules } from '../src/commands.ts';
import { buildContexts } from '../src/contexts.ts';
import { CanonError } from '../src/core.ts';
import { loadModules, resolveSelection } from '../src/modules.ts';
import type { Scope } from '../src/steps.ts';
import { commandsAcross, removalsAcross } from '../src/steps.ts';
import { EXAMPLE_ROOT, fixtureRoot } from './fixtures.ts';

type Fixture = { manifest: Record<string, unknown>; files?: Record<string, string> };

function repo(modules: Record<string, Fixture>): string {
  const root = fixtureRoot(Object.fromEntries(Object.entries(modules).map(([id, { manifest }]) => [id, manifest])), []);
  for (const [id, { files = {} }] of Object.entries(modules)) {
    mkdirSync(join(root, 'modules', id, 'files'), { recursive: true });
    for (const [name, text] of Object.entries(files)) writeFileSync(join(root, 'modules', id, 'files', name), text);
  }
  return root;
}

const file = (path: string, extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  path,
  template: 't.tpl',
  mode: 'managed',
  ...extra,
});
const t = { 't.tpl': 'x' };

const failsWith = (run: () => unknown, code: string): void =>
  assert.throws(run, (error) => error instanceof CanonError && error.code === code);

// core lands everywhere; web provides ui; api provides api; `styling` needs ui; `db` needs api; `orm` needs what `db` gives.
const catalog = (): string =>
  repo({
    core: {
      manifest: {
        kind: 'core',
        provides: ['lang:typescript'],
        files: [file('biome.json', { at: 'root' }), file('local.txt')],
      },
      files: t,
    },
    web: {
      manifest: {
        kind: 'foundation',
        app: 'web',
        provides: ['ui'],
        scaffold: { run: ['new', '{{appName}}'] },
        files: [file('web.txt')],
      },
      files: t,
    },
    api: {
      manifest: {
        kind: 'foundation',
        app: 'api',
        provides: ['api'],
        scaffold: { run: ['new', '{{appName}}'] },
        files: [file('api.txt')],
      },
      files: t,
    },
    styling: { manifest: { requires: ['ui'], files: [file('style.txt')] }, files: t },
    db: { manifest: { requires: ['api'], provides: ['db'], files: [file('db.txt')] }, files: t },
    orm: { manifest: { requires: ['db'], files: [file('orm.txt')] }, files: t },
  });

const contexts = (ids: string[], topology = 'monorepo'): ReturnType<typeof buildContexts> => {
  const modules = resolveSelection(ids, loadModules(catalog()), new Set(), topology);
  return buildContexts(modules, topology, 'demo', capabilitiesFor(modules, undefined), []);
};

const idsOf = (context: { modules: { id: string }[] } | undefined): string[] =>
  (context?.modules ?? []).map((module) => module.id).sort();

test('a shared module lands in every app whose capabilities meet its requires, and only there', () => {
  const { apps } = contexts(['core', 'web', 'api', 'styling', 'db', 'orm']);

  assert.deepEqual(
    apps.map((app) => app.appDir),
    ['apps/web', 'apps/api'],
  );
  assert.deepEqual(idsOf(apps[0]), ['core', 'styling', 'web']);
  assert.deepEqual(idsOf(apps[1]), ['api', 'core', 'db', 'orm']);
});

test('what a landed module provides opens the next one, whatever the order they were chosen in', () => {
  assert.ok(idsOf(contexts(['orm', 'db', 'api', 'core', 'web']).apps[1]).includes('orm'));
});

test('the apps come in a fixed order whatever the order the modules were chosen in', () => {
  assert.deepEqual(
    contexts(['api', 'web', 'core']).apps.map((app) => app.appName),
    ['web', 'api'],
  );
});

test('the root sees every module; a single app has no apps at all', () => {
  assert.equal(contexts(['core', 'web', 'api']).root.modules.length, 3);

  const single = contexts(['core', 'web'], 'single-app');
  assert.deepEqual(single.apps, []);
  assert.equal(single.root.appDir, '');
  assert.equal(single.root.appName, 'demo');
});

test('two foundations of one app are APP_DOUBLE, and a scaffold with no app is APP_INVALID', () => {
  const root = repo({
    core: { manifest: { kind: 'core' }, files: t },
    web: { manifest: { kind: 'foundation', app: 'web', scaffold: { run: ['a'] } }, files: t },
    web2: { manifest: { kind: 'foundation', app: 'web', scaffold: { run: ['b'] } }, files: t },
    loose: { manifest: { kind: 'foundation', scaffold: { run: ['c'] } }, files: t },
  });
  const build = (list: string[]): unknown =>
    buildContexts(resolveSelection(list, loadModules(root), new Set(), 'monorepo'), 'monorepo', 'demo', new Set(), []);

  failsWith(() => build(['core', 'web', 'web2']), 'APP_DOUBLE');
  failsWith(() => build(['core', 'loose']), 'APP_INVALID');
});

test('two scaffolds are SCAFFOLD_DOUBLE in a single app and fine in a monorepo', () => {
  const root = catalog();

  failsWith(() => resolveSelection(['core', 'web', 'api'], loadModules(root)), 'SCAFFOLD_DOUBLE');
  assert.equal(resolveSelection(['core', 'web', 'api'], loadModules(root), new Set(), 'monorepo').length, 3);
});

test('a file marked at root is planned once, at the root; the others are planned per app', () => {
  const { root, apps } = contexts(['core', 'web', 'api']);
  const paths = (plan: { path: string }[]): string[] => plan.map((entry) => entry.path).sort();
  const web = apps[0];
  assert.ok(web);

  assert.deepEqual(paths(buildPlan(root.modules, {}, root.capabilities, () => undefined, {}, true)), ['biome.json']);
  assert.deepEqual(paths(buildPlan(web.modules, {}, web.capabilities, () => undefined, {}, false)), [
    'local.txt',
    'web.txt',
  ]);
});

const scopeFor = (module: Scope['modules'][number], appDir: string, rootOnly: boolean): Scope => ({
  modules: [module],
  answers: {},
  capabilities: new Set(),
  cwd: appDir === '' ? '/p' : `/p/${appDir}`,
  appDir,
  rootOnly,
});

test('commands run by stage first, then the root before the apps, whichever scope declared them', () => {
  const root = repo({
    core: {
      manifest: {
        kind: 'core',
        commands: [
          { run: ['root-setup'], at: 'root' },
          { run: ['root-derive'], at: 'root', stage: 'derive' },
        ],
      },
    },
    web: {
      manifest: {
        kind: 'foundation',
        app: 'web',
        commands: [{ run: ['web-setup'] }, { run: ['web-generate'], stage: 'generate' }],
      },
    },
  });
  const [core, web] = resolveSelection(['core', 'web'], loadModules(root), new Set(), 'monorepo');
  assert.ok(core && web);

  assert.deepEqual(
    commandsAcross([scopeFor(web, 'apps/web', false), scopeFor(core, '', true)]).map((entry) => [
      entry.run[0],
      entry.cwd,
    ]),
    [
      ['root-setup', '/p'],
      ['web-setup', '/p/apps/web'],
      ['web-generate', '/p/apps/web'],
      ['root-derive', '/p'],
    ],
  );
});

test('removals are relative to the project root, prefixed with their app', () => {
  const root = repo({
    web: {
      manifest: { kind: 'foundation', app: 'web', remove: [{ path: '.oxlintrc.json' }, { path: 'x', at: 'root' }] },
    },
  });
  const [web] = resolveSelection(['web'], loadModules(root), new Set(), 'monorepo');
  assert.ok(web);

  assert.deepEqual(removalsAcross([scopeFor(web, 'apps/web', false), scopeFor(web, '', true)]), [
    'apps/web/.oxlintrc.json',
    'x',
  ]);
});

test('create --modules takes --topology, and refuses one it does not know', () => {
  const pick = (topology: string): string =>
    selectionFromModules(EXAMPLE_ROOT, 'demo', ['framework-react-vite'], undefined, topology).topology;

  assert.equal(pick('monorepo'), 'monorepo');
  failsWith(() => pick('star'), 'ARG_INVALID');
});

test('without a context split (a single app) every file is planned, whatever its at', () => {
  const { root } = contexts(['core', 'web'], 'single-app');

  assert.deepEqual(
    buildPlan(root.modules, {}, root.capabilities)
      .map((entry) => entry.path)
      .sort(),
    ['biome.json', 'local.txt', 'web.txt'],
  );
});

test('one module can claim a path once for the root and once for an app', () => {
  const root = repo({
    core: { manifest: { kind: 'core', files: [file('package.json', { at: 'root' }), file('package.json')] }, files: t },
  });

  assert.equal(resolveSelection(['core'], loadModules(root), new Set(), 'monorepo').length, 1);
});

test("an app's context also sees what the other apps' foundations provide, under the app's name", () => {
  const { apps, root } = contexts(['core', 'web', 'api', 'styling', 'db']);
  const [web, api] = apps;
  assert.ok(web && api);

  assert.ok(api.capabilities.has('web:ui'), 'the API sees the web foundation');
  assert.ok(web.capabilities.has('api:api'), 'the web sees the API foundation');
  assert.ok(!web.capabilities.has('web:ui'), 'an app does not see itself under its own name');
  assert.ok(!api.capabilities.has('web:db'), 'only a foundation is named, not what a shared module provides');
  assert.ok(!root.capabilities.has('web:ui'), 'the root already holds the union, unprefixed');
});

test('a file of one app can depend on the other app, and only lands where that holds', () => {
  const root = repo({
    core: { manifest: { kind: 'core', files: [] }, files: t },
    web: {
      manifest: { kind: 'foundation', app: 'web', provides: ['ui'], scaffold: { run: ['new'] }, files: [] },
      files: t,
    },
    api: {
      manifest: {
        kind: 'foundation',
        app: 'api',
        provides: ['api'],
        scaffold: { run: ['new'] },
        files: [
          file('with-web.txt', { requires: ['web:ui'] }),
          file('with-docs.txt', { requires: ['docs:ui'] }),
          file('plain.txt', { unless: ['web:ui'] }),
        ],
      },
      files: t,
    },
  });
  const modules = resolveSelection(['core', 'web', 'api'], loadModules(root), new Set(), 'monorepo');
  const { apps } = buildContexts(modules, 'monorepo', 'demo', capabilitiesFor(modules, undefined), []);
  const api = apps.find((app) => app.appName === 'api');
  assert.ok(api);

  const paths = buildPlan(api.modules, {}, api.capabilities, () => undefined, {}, false).map((entry) => entry.path);
  assert.deepEqual(paths, ['with-web.txt']);
});
