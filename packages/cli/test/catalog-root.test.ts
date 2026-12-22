import { strict as assert } from 'node:assert';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { catalogRootOrFail, findCatalogRoot, takeCatalogFlag } from '../src/catalog-root.ts';
import { CANON_ROOT, CATALOG_ENV, ERROR_CODE, engineLayout, FLAG, LOCALE } from '../src/constants.ts';
import { CanonError } from '../src/core.ts';
import { loadCatalogDefaults } from '../src/modules.ts';
import { EXAMPLE_ROOT, fixtureRoot } from './fixtures.ts';

const emptyFolder = (): string => mkdtempSync(join(tmpdir(), 'canon-engine-'));

test('--catalog is taken out of the arguments wherever it is, and needs a folder', () => {
  assert.deepEqual(takeCatalogFlag(['create', 'demo', FLAG.catalog, 'mine', '--dry-run']), {
    args: ['create', 'demo', '--dry-run'],
    catalog: 'mine',
  });
  assert.deepEqual(takeCatalogFlag([FLAG.catalog, 'mine', 'matrix']), { args: ['matrix'], catalog: 'mine' });
  assert.deepEqual(takeCatalogFlag(['create', 'demo']), { args: ['create', 'demo'] });
  assert.throws(() => takeCatalogFlag(['create', 'demo', FLAG.catalog]), CanonError);
  assert.throws(() => takeCatalogFlag([FLAG.catalog, '--dry-run']), CanonError);
});

test('the flag wins over the environment, both over a catalog next to the engine', () => {
  const engineRoot = fixtureRoot({}, []);
  const cwd = '/work';
  assert.equal(findCatalogRoot({ flag: 'a', env: '/b', engineRoot, cwd }), '/work/a');
  assert.equal(findCatalogRoot({ env: '/b', engineRoot, cwd }), '/b');
  assert.equal(findCatalogRoot({ env: '', engineRoot, cwd }), engineRoot, 'an empty variable is not a catalog');
  assert.equal(findCatalogRoot({ engineRoot, cwd }), engineRoot);
});

test('an engine with no catalog beside it finds none, and a command that needs one says how to give it', () => {
  const engineRoot = emptyFolder();
  assert.equal(findCatalogRoot({ engineRoot, cwd: engineRoot }), undefined);
  assert.throws(
    () => catalogRootOrFail({ engineRoot, cwd: engineRoot }),
    (error: unknown) =>
      error instanceof CanonError &&
      error.code === ERROR_CODE.CATALOG_MISSING &&
      error.message.includes(FLAG.catalog) &&
      error.message.includes(CATALOG_ENV),
  );
});

test('the default locale comes from the catalog, and a catalog that sets none gets en-US', () => {
  const root = fixtureRoot({}, []);
  assert.equal(loadCatalogDefaults(root).locale, LOCALE.enUS);

  writeFileSync(join(root, 'categories.json'), JSON.stringify({ defaults: { locale: 'es-MX' }, categories: [] }));
  assert.equal(loadCatalogDefaults(root).locale, LOCALE.esMX);

  writeFileSync(join(root, 'categories.json'), JSON.stringify({ defaults: { locale: 'xx-XX' }, categories: [] }));
  assert.throws(() => loadCatalogDefaults(root), CanonError);
  writeFileSync(join(root, 'categories.json'), JSON.stringify({ defaults: [], categories: [] }));
  assert.throws(() => loadCatalogDefaults(root), CanonError);
});

test('an engine copied without its catalog still prints help, and create asks for a catalog', () => {
  const engineRoot = emptyFolder();
  const src = join(engineRoot, 'packages', 'cli', 'src');
  mkdirSync(src, { recursive: true });
  cpSync(join(CANON_ROOT, 'packages', 'cli', 'src'), src, { recursive: true });
  cpSync(join(CANON_ROOT, 'packages', 'cli', 'package.json'), join(engineRoot, 'packages', 'cli', 'package.json'));
  const env = { ...process.env, [CATALOG_ENV]: '', NO_COLOR: '1' };
  const run = (...args: string[]) =>
    spawnSync(process.execPath, [join(src, 'canon.ts'), ...args], { cwd: engineRoot, env, encoding: 'utf8' });

  const help = run('help');
  assert.equal(help.status, 0, help.stderr);
  assert.match(help.stdout, new RegExp(FLAG.catalog));

  const create = run('create', 'demo', FLAG.recipe, 'webapp');
  assert.equal(create.status, 1);
  assert.match(create.stdout, new RegExp(ERROR_CODE.CATALOG_MISSING));

  const mistyped = run(FLAG.catalog, join(engineRoot, 'nowhere'), 'create', 'demo', FLAG.recipe, 'webapp');
  assert.equal(mistyped.status, 1);
  assert.match(mistyped.stdout, new RegExp(`${ERROR_CODE.CATALOG_MISSING}.*nowhere`));

  const pointed = run(FLAG.catalog, EXAMPLE_ROOT, 'help');
  assert.match(pointed.stdout, new RegExp(`catalog: ${EXAMPLE_ROOT}`));
});

test('the engine finds its own files from the sources of a clone and from the build of the package', () => {
  assert.deepEqual(engineLayout('/repo/packages/cli/src'), {
    root: '/repo',
    sources: '/repo/packages/cli/src',
    exampleCatalog: '/repo/examples/catalog',
    installed: false,
  });
  assert.deepEqual(engineLayout('/app/node_modules/pkg/dist'), {
    root: '/app/node_modules/pkg',
    sources: '/app/node_modules/pkg/src',
    exampleCatalog: '/app/node_modules/pkg/catalog',
    installed: true,
  });
});
