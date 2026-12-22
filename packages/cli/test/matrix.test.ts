import { strict as assert } from 'node:assert';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { loadCatalog, universalCapabilities, withAutoModules } from '../src/catalog.ts';
import { ERROR_CODE, FILE } from '../src/constants.ts';
import { CanonError } from '../src/core.ts';
import type { LoggedRunner } from '../src/engine.ts';
import { engineDigest, engineParts } from '../src/engine-digest.ts';
import { fingerprinter } from '../src/fingerprint.ts';
import type { MatrixSpec } from '../src/matrix.ts';
import { loadMatrixSpec, matrixCases, mergeResults, parseResults } from '../src/matrix.ts';
import {
  currentFingerprints,
  lockFor,
  parseJobs,
  runMatrix as runMatrixLoudly,
  selectCases,
} from '../src/matrix-run.ts';
import { loadModules, loadRecipes, resolveSelection } from '../src/modules.ts';
import { loadVersions } from '../src/versions.ts';
import { EXAMPLE_ROOT, fixtureRoot } from './fixtures.ts';

const CATEGORIES = [
  { id: 'framework-web', title: 'Framework', area: 'web', order: 10, pivot: true, preselected: true },
  { id: 'styling', title: 'Styling', area: 'web', order: 20, preselected: true, requires: ['ui'] },
  { id: 'icons', title: 'Icons', area: 'web', order: 30, preselected: true, requires: ['ui'] },
  { id: 'charts', title: 'Charts', area: 'web', order: 40, preselected: false, requires: ['ui'] },
];

// The runner reports on stdout, which the test runner also uses to talk to its child: text written there between two
// of its messages can corrupt one, and the file then fails at random.
const runMatrix: typeof runMatrixLoudly = async (...args) => {
  const write = process.stdout.write.bind(process.stdout);
  process.stdout.write = ((chunk: string | Uint8Array, ...rest: never[]): boolean =>
    typeof chunk === 'string' ? true : write(chunk, ...rest)) as typeof process.stdout.write;
  try {
    return await runMatrixLoudly(...args);
  } finally {
    process.stdout.write = write;
  }
};

const MODULES = {
  core: { kind: 'core', provides: ['lang:typescript'] },
  angular: { kind: 'foundation', category: 'framework-web', provides: ['framework:angular', 'ui'], recommended: true },
  react: { kind: 'foundation', category: 'framework-web', provides: ['framework:react', 'ui'] },
  tailwind: { category: 'styling', requires: ['ui'], recommended: true },
  sass: { category: 'styling', requires: ['ui'] },
  lucide: { category: 'icons', requires: ['ui'], recommended: true },
  chartjs: { category: 'charts', requires: ['ui'], proof: [['{{packageManager}}', 'run', 'prove']] },
  ngzorro: { category: 'styling', requires: ['framework:angular'] },
  'react-only': { category: 'icons', requires: ['framework:react'], recommended: true },
};

const BASE = ['core', 'angular', 'tailwind', 'lucide'];
const NO_SPEC: MatrixSpec = { bases: [], extra: [], pairs: [] };

function generate(spec: MatrixSpec = NO_SPEC): ReturnType<typeof matrixCases> {
  const root = fixtureRoot(MODULES, CATEGORIES);
  return matrixCases({ categories: loadCatalog(root), catalog: loadModules(root), base: BASE, spec });
}

const byId = (cases: ReturnType<typeof generate>, id: string): string[] | undefined =>
  cases.find((entry) => entry.id === id)?.modules;

test('every way the menu differs from the default becomes one case', () => {
  const cases = generate();

  assert.deepEqual(byId(cases, 'default'), BASE);
  assert.deepEqual(byId(cases, 'with-sass'), ['core', 'angular', 'lucide', 'sass']);
  assert.deepEqual(byId(cases, 'with-ngzorro'), ['core', 'angular', 'lucide', 'ngzorro']);
  assert.deepEqual(byId(cases, 'with-chartjs'), [...BASE, 'chartjs']);
  assert.deepEqual(byId(cases, 'without-styling'), ['core', 'angular', 'lucide']);
  assert.deepEqual(byId(cases, 'without-icons'), ['core', 'angular', 'tailwind']);
});

test('a category empty in the default has no "without" case', () => {
  assert.equal(byId(generate(), 'without-charts'), undefined);
});

test('another framework brings what it recommends, and nothing that needs the first one', () => {
  const cases = generate();

  assert.deepEqual(byId(cases, 'with-react'), ['core', 'react', 'tailwind', 'lucide']);
});

test('extra cases and pairs come from the spec, a pair replacing what its categories held', () => {
  const cases = generate({
    bases: [],
    extra: [
      { id: 'plain', why: 'no framework', modules: ['core'] },
      { id: 'production', why: 'guards', rigor: 'production' },
    ],
    pairs: [{ modules: ['sass', 'chartjs'], why: 'they share a page' }],
  });

  assert.deepEqual(byId(cases, 'plain'), ['core']);
  assert.equal(cases.find((entry) => entry.id === 'production')?.rigor, 'production');
  assert.deepEqual(byId(cases, 'pair-sass-chartjs'), ['core', 'angular', 'lucide', 'sass', 'chartjs']);
});

test('the same selection reached two ways is one case, the first name wins', () => {
  const cases = generate({ bases: [], extra: [{ id: 'again', why: 'same as default', modules: BASE }], pairs: [] });

  assert.equal(cases.filter((entry) => entry.modules.join() === BASE.join() && entry.rigor === 'experiment').length, 1);
  assert.equal(byId(cases, 'again'), undefined);
});

test('the spec is validated', () => {
  const root = mkdtempSync(join(tmpdir(), 'canon-matrix-'));
  const code = (spec: unknown): string | undefined => {
    writeFileSync(join(root, FILE.matrix), JSON.stringify(spec));
    try {
      loadMatrixSpec(root);
    } catch (error) {
      return error instanceof CanonError ? error.code : undefined;
    }
    return undefined;
  };

  assert.equal(code({ extra: [{ id: 'x' }] }), ERROR_CODE.MATRIX_INVALID);
  assert.equal(code({ extra: [{ id: 'x', why: 'y', rigor: 'lax' }] }), ERROR_CODE.MATRIX_INVALID);
  assert.equal(code({ pairs: [{ modules: ['a'], why: 'y' }] }), ERROR_CODE.MATRIX_INVALID);
  assert.equal(code({ extra: [], pairs: [{ modules: ['a', 'b'], why: 'y' }] }), undefined);
  assert.deepEqual(loadMatrixSpec(mkdtempSync(join(tmpdir(), 'canon-matrix-'))), NO_SPEC);
});

const result = (passed: boolean): ReturnType<typeof parseResults>['results'][string] => ({
  kind: 'base',
  modules: ['core'],
  rigor: 'experiment',
  passed,
  at: '2026-09-24',
  canon: { commit: 'abc1234', dirty: false },
  versions: {},
});

test('a partial run updates its cases; a full run drops the ones that no longer exist', () => {
  const previous = { schemaVersion: 1 as const, results: { b: result(true), gone: result(true) } };

  assert.deepEqual(Object.keys(mergeResults(previous, { a: result(false), b: result(false) }, false).results), [
    'a',
    'b',
    'gone',
  ]);
  assert.deepEqual(Object.keys(mergeResults(previous, { a: result(false), b: result(false) }, true).results), [
    'a',
    'b',
  ]);
  assert.equal(mergeResults(previous, { b: result(false) }, false).results.b?.passed, false);
});

test('results that are missing or malformed read as empty', () => {
  assert.deepEqual(parseResults(undefined).results, {});
  assert.deepEqual(parseResults('{"nope":1}').results, {});
});

test('--jobs must be a positive whole number', () => {
  assert.equal(parseJobs('4'), 4);
  assert.throws(() => parseJobs('0'), CanonError);
  assert.throws(() => parseJobs('two'), CanonError);
});

test('work that shares a resource runs one at a time, and work that does not, together', async () => {
  const exclusively = lockFor();
  const events: string[] = [];
  const job = (name: string, resources: string[]): Promise<void> =>
    exclusively(resources, async () => {
      events.push(`start ${name}`);
      await new Promise((resolve) => setTimeout(resolve, 5));
      events.push(`end ${name}`);
    });

  await Promise.all([job('a', ['ports']), job('b', ['ports', 'disk']), job('c', ['disk']), job('free', [])]);

  const order = (name: string): [number, number] => [events.indexOf(`start ${name}`), events.indexOf(`end ${name}`)];
  const apart = (x: string, y: string): boolean => order(x)[1] < order(y)[0] || order(y)[1] < order(x)[0];
  assert.ok(apart('a', 'b') && apart('b', 'c'));
  assert.ok(events.indexOf('start free') < events.indexOf('end a'));
});

function runnerRepo(): string {
  const root = fixtureRoot(MODULES, CATEGORIES);
  writeFileSync(
    join(root, FILE.versions),
    JSON.stringify({
      schemaVersion: 1,
      runtime: { node: { channel: 'lts-active', source: 'test', resolved: '24', resolvedAt: '2026-09-24' } },
      packageManager: {
        name: 'pnpm',
        channel: 'latest-stable',
        source: 'test',
        resolved: '12.6.0',
        resolvedAt: '2026-09-24',
      },
      packages: {},
      holds: {},
    }),
  );
  mkdirSync(join(root, 'recipes'), { recursive: true });
  writeFileSync(
    join(root, 'recipes', 'default.json'),
    JSON.stringify({
      id: 'default',
      name: 'Default',
      description: 'test',
      status: 'approved',
      topology: 'single-app',
      modules: BASE,
      asks: [],
    }),
  );
  return root;
}

test('the runner creates then verifies each case, records failures with their step, and writes the evidence', async () => {
  const root = runnerRepo();
  const calls: string[] = [];
  const exec: LoggedRunner = (_cwd, argv, log) => {
    calls.push(argv.includes('create') ? `create ${argv[3]}` : `verify ${log}`);
    const failing = argv.includes('with-sass') && argv.includes('create');
    const failingVerify = log.includes('with-chartjs.verify');
    return Promise.resolve(failing || failingVerify ? 1 : 0);
  };

  const run = await runMatrix(root, {
    jobs: 2,
    keep: false,
    stamp: 'run-1',
    exec,
    probe: () => ({ ok: true, output: 'abc1234\n' }),
  });

  assert.equal(run.results['with-sass']?.failedStep, 'create');
  assert.equal(run.results['with-chartjs']?.failedStep, 'verify');
  assert.equal(run.results.default?.passed, true);
  assert.equal(
    calls.some((call) => call.startsWith('verify') && call.includes('with-sass')),
    false,
  );

  const saved = parseResults(readFileSync(join(root, FILE.matrixResults), 'utf8'));
  assert.equal(saved.results.default?.canon.commit, 'abc1234');
  assert.equal(saved.results.default?.canon.dirty, true);
  assert.equal(Object.keys(saved.results).length, run.cases.length);
});

test('a failed case is reported with its first error and the versions that moved since it last ran', async () => {
  const root = runnerRepo();
  const versions = (resolved: string): void => {
    const manifest = JSON.parse(readFileSync(join(root, FILE.versions), 'utf8'));
    manifest.packages = { dummy: { channel: 'latest-stable', source: 'npm', resolved, resolvedAt: '2026-09-24' } };
    writeFileSync(join(root, FILE.versions), JSON.stringify(manifest));
  };
  const exec =
    (failing: boolean): LoggedRunner =>
    (_cwd, _argv, log) => {
      const fails = failing && log.includes('with-chartjs.verify');
      if (fails) writeFileSync(log, 'starting\nsrc/main.ts(9,1): error TS2353: boom\n');
      return Promise.resolve(fails ? 1 : 0);
    };
  const quiet = { jobs: 2, keep: false, exec: undefined, probe: () => ({ ok: true, output: 'abc1234\n' }) };
  const printed: string[] = [];
  const write = process.stdout.write.bind(process.stdout);
  const capture = async (stamp: string, failing: boolean): Promise<string> => {
    printed.length = 0;
    process.stdout.write = ((chunk: string | Uint8Array, ...rest: never[]): boolean => {
      if (typeof chunk !== 'string') return write(chunk, ...rest);
      printed.push(chunk);
      return true;
    }) as typeof process.stdout.write;
    try {
      await runMatrixLoudly(root, { ...quiet, stamp, exec: exec(failing) });
    } finally {
      process.stdout.write = write;
    }
    return printed.join('');
  };

  versions('1.0.0');
  const first = await capture('one', true);
  assert.match(first, /first error\s+src\/main\.ts\(9,1\): error TS2353: boom/);
  assert.match(first, /no earlier result/);
  assert.match(first, /--ids [^\n]*with-chartjs/);

  await capture('two', false);
  versions('2.0.0');
  const second = await capture('three', true);
  assert.match(second, /since its earlier run \([\d-]+, passed\)\s+dummy 1\.0\.0 → 2\.0\.0/);
});

test('--only runs the cases that include the module and keeps the other results', async () => {
  const root = runnerRepo();
  const exec: LoggedRunner = () => Promise.resolve(0);
  const options = { jobs: 1, keep: false, stamp: 'run-2', exec, probe: () => ({ ok: true, output: '' }) };

  await runMatrix(root, options);
  const before = Object.keys(parseResults(readFileSync(join(root, FILE.matrixResults), 'utf8')).results);
  const partial = await runMatrix(root, { ...options, only: 'chartjs' });

  assert.deepEqual(Object.keys(partial.results), ['with-chartjs']);
  assert.deepEqual(Object.keys(parseResults(readFileSync(join(root, FILE.matrixResults), 'utf8')).results), before);
  await assert.rejects(runMatrix(root, { ...options, only: 'nope' }), CanonError);
});

test('a passing case leaves its logs and no project unless --keep', async () => {
  const root = runnerRepo();
  const exec: LoggedRunner = (cwd, argv) => {
    if (argv.includes('create')) mkdirSync(join(cwd, argv[3] ?? 'x'), { recursive: true });
    return Promise.resolve(0);
  };
  const base = { jobs: 1, only: 'chartjs', exec, probe: () => ({ ok: true, output: '' }) };

  await runMatrix(root, { ...base, keep: false, stamp: 'gone' });
  await runMatrix(root, { ...base, keep: true, stamp: 'kept' });

  assert.equal(existsSync(join(root, 'sandbox/matrix/gone/with-chartjs')), false);
  assert.equal(existsSync(join(root, 'sandbox/matrix/kept/with-chartjs')), true);
});

// What `canon create` does first with a case, without the install: a pair that swaps a database and leaves its ORM, or three modules that
// conflict, fails here in milliseconds and not after a minute of scaffolding.
test('every case of the real matrix resolves to a selection the catalog accepts', () => {
  const catalog = loadModules(EXAMPLE_ROOT);
  const unresolved: string[] = [];
  for (const entry of selectCases(EXAMPLE_ROOT, undefined)) {
    try {
      const ids = withAutoModules(entry.modules, catalog, entry.rigor, entry.topology);
      resolveSelection(ids, catalog, universalCapabilities(entry.rigor, entry.topology), entry.topology);
    } catch (error) {
      unresolved.push(`${entry.id}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  assert.deepEqual(unresolved, []);
});

test('the real matrix.json names only modules that exist', () => {
  const catalog = loadModules(EXAMPLE_ROOT);
  const spec = loadMatrixSpec(EXAMPLE_ROOT);
  const named = [...spec.extra.flatMap((entry) => entry.modules ?? []), ...spec.pairs.flatMap((pair) => pair.modules)];

  for (const id of named) assert.ok(catalog.has(id), `${id} is in matrix.json but not in modules/`);
});

test("a module's proof commands run after verify, rendered, and their failure is its own step", async () => {
  const root = runnerRepo();
  const seen: string[] = [];
  const exec: LoggedRunner = (_cwd, argv, log) => {
    seen.push(`${argv.join(' ')} > ${log.split('/').pop()}`);
    return Promise.resolve(argv.includes('prove') ? 1 : 0);
  };

  const run = await runMatrix(root, {
    jobs: 1,
    keep: false,
    stamp: 'proof',
    only: 'chartjs',
    exec,
    probe: () => ({ ok: true, output: '' }),
  });

  assert.equal(run.results['with-chartjs']?.failedStep, 'proof');
  assert.deepEqual(
    seen.slice(-2).map((line) => line.split(' > ')),
    [
      ['pnpm run verify', 'with-chartjs.verify.log'],
      ['pnpm run prove', 'with-chartjs.proof-1.log'],
    ],
  );
});

const API_CATEGORIES = [
  ...CATEGORIES,
  { id: 'framework-api', title: 'API framework', area: 'api', order: 10, pivot: true, preselected: true },
  { id: 'orm', title: 'ORM', area: 'api', order: 20, preselected: true, requires: ['api'] },
  { id: 'auth', title: 'Auth', area: 'api', order: 30, preselected: false, requires: ['api'] },
  { id: 'database', title: 'Database', area: 'api', order: 40, preselected: true, requires: ['api'] },
  { id: 'orm-pg', title: 'ORM (Postgres)', area: 'api', order: 50, preselected: true, requires: ['db:postgres'] },
];

const API_MODULES = {
  ...MODULES,
  nest: { kind: 'foundation', category: 'framework-api', provides: ['framework:nest', 'api'], recommended: true },
  drizzle: { category: 'orm', requires: ['api'], recommended: true },
  prisma: { category: 'orm', requires: ['api'] },
  authlib: { category: 'auth', requires: ['api'] },
  pg: { category: 'database', provides: ['db:postgres'], requires: ['api'], recommended: true },
  ormpg: { category: 'orm-pg', requires: ['db:postgres'], recommended: true },
};

const API_BASE = ['core', 'nest', 'drizzle'];

function generateWithApi(spec: MatrixSpec = { ...NO_SPEC, bases: ['api'] }): ReturnType<typeof matrixCases> {
  const root = fixtureRoot(API_MODULES, API_CATEGORIES);
  return matrixCases({
    categories: loadCatalog(root),
    catalog: loadModules(root),
    base: BASE,
    others: [{ id: 'api', modules: API_BASE }],
    spec,
  });
}

test('a second base gets its own cases, named after its recipe', () => {
  const cases = generateWithApi();

  assert.deepEqual(byId(cases, 'api'), API_BASE);
  assert.deepEqual(byId(cases, 'api-with-prisma'), ['core', 'nest', 'prisma']);
  assert.deepEqual(byId(cases, 'api-with-authlib'), [...API_BASE, 'authlib']);
  assert.deepEqual(byId(cases, 'api-without-orm'), ['core', 'nest']);
  assert.deepEqual(byId(cases, 'default'), BASE);
});

test("a base does not turn into one that has another area's framework", () => {
  const cases = generateWithApi();

  assert.equal(cases.filter((entry) => entry.id.startsWith('api-with-') && entry.modules.includes('react')).length, 0);
  assert.equal(byId(cases, 'api-with-angular'), undefined);
  assert.equal(byId(cases, 'with-nest'), undefined);
});

test('with no other base the cases are the default ones alone', () => {
  const alone = generate();
  const plain = matrixCases({
    categories: loadCatalog(fixtureRoot(MODULES, CATEGORIES)),
    catalog: loadModules(fixtureRoot(MODULES, CATEGORIES)),
    base: BASE,
    spec: NO_SPEC,
  });

  assert.deepEqual(
    plain.map((entry) => entry.id),
    alone.map((entry) => entry.id),
  );
});

test('an extra or a pair can start from another base', () => {
  const cases = generateWithApi({
    bases: ['api'],
    extra: [{ id: 'api-production', why: 'guards', base: 'api', rigor: 'production' }],
    pairs: [{ modules: ['prisma', 'authlib'], why: 'they share a table', base: 'api' }],
  });

  assert.deepEqual(byId(cases, 'api-production'), API_BASE);
  assert.deepEqual(byId(cases, 'pair-prisma-authlib'), ['core', 'nest', 'prisma', 'authlib']);
});

test('a recipe at production rigor makes its cases at production', () => {
  const root = fixtureRoot(API_MODULES, API_CATEGORIES);
  const cases = matrixCases({
    categories: loadCatalog(root),
    catalog: loadModules(root),
    base: BASE,
    others: [{ id: 'api', modules: API_BASE, rigor: 'production' }],
    spec: { ...NO_SPEC, bases: ['api'] },
  });
  const rigorOf = (id: string): string | undefined => cases.find((entry) => entry.id === id)?.rigor;

  assert.equal(rigorOf('api'), 'production');
  assert.equal(rigorOf('api-with-prisma'), 'production');
  assert.equal(rigorOf('api-without-orm'), 'production');
  assert.equal(rigorOf('default'), 'experiment', 'the default recipe keeps its own');
});

test('an entry can start from a recipe that is not a base: its modules, topology and rigor, not the default', () => {
  const root = fixtureRoot(API_MODULES, API_CATEGORIES);
  const cases = matrixCases({
    categories: loadCatalog(root),
    catalog: loadModules(root),
    base: BASE,
    recipes: [{ id: 'shop', modules: API_BASE, topology: 'monorepo', rigor: 'production' }],
    spec: {
      bases: [],
      extra: [
        { id: 'shop', why: 'the recipe as it is', base: 'shop' },
        { id: 'shop-relaxed', why: 'its own rigor', base: 'shop', rigor: 'experiment' },
      ],
      pairs: [{ modules: ['prisma', 'authlib'], why: 'they share a table', base: 'shop' }],
    },
  });
  const find = (id: string): (typeof cases)[number] | undefined => cases.find((entry) => entry.id === id);

  assert.deepEqual(find('shop')?.modules, API_BASE);
  assert.equal(find('shop')?.topology, 'monorepo');
  assert.equal(find('shop')?.rigor, 'production');
  assert.equal(find('shop-relaxed')?.rigor, 'experiment');
  assert.equal(find('pair-prisma-authlib')?.rigor, 'production');
  assert.equal(find('shop-with-prisma'), undefined, 'a recipe that is not a base is not varied');
});

test('the spec validates its bases, and a base that is not a recipe stops the selection', () => {
  const root = mkdtempSync(join(tmpdir(), 'canon-matrix-'));
  writeFileSync(join(root, FILE.matrix), JSON.stringify({ bases: 'api' }));
  assert.throws(() => loadMatrixSpec(root), CanonError);

  const repo = runnerRepo();
  writeFileSync(join(repo, FILE.matrix), JSON.stringify({ bases: ['ghost'] }));
  assert.throws(
    () => selectCases(repo, undefined),
    (error: unknown) => error instanceof CanonError && error.code === ERROR_CODE.MATRIX_INVALID,
  );

  writeFileSync(join(repo, FILE.matrix), JSON.stringify({ extra: [{ id: 'x', why: 'y', base: 'ghost' }] }));
  assert.throws(
    () => selectCases(repo, undefined),
    (error: unknown) => error instanceof CanonError && error.code === ERROR_CODE.MATRIX_INVALID,
    'an entry that starts from a recipe that does not exist is an error, not the default',
  );
});

test('exact case ids select exactly those cases, and a mistyped id is an error, not a silent skip', () => {
  const cases = selectCases(EXAMPLE_ROOT, undefined, ['default', 'api']);
  assert.deepEqual(cases.map((entry) => entry.id).sort(), ['api', 'default']);

  assert.throws(
    () => selectCases(EXAMPLE_ROOT, undefined, ['default', 'defualt']),
    (error: unknown) =>
      error instanceof CanonError && error.code === ERROR_CODE.ARG_INVALID && error.message.includes('"defualt"'),
  );
});

test('taking a choice away takes what needed it too', () => {
  const root = fixtureRoot(API_MODULES, API_CATEGORIES);
  const cases = matrixCases({
    categories: loadCatalog(root),
    catalog: loadModules(root),
    base: BASE,
    others: [{ id: 'api', modules: [...API_BASE, 'pg', 'ormpg'] }],
    spec: { ...NO_SPEC, bases: ['api'] },
  });

  assert.deepEqual(byId(cases, 'api-without-database'), ['core', 'nest', 'drizzle']);
});

const MONOREPO_MODULES = {
  ...API_MODULES,
  angular: { ...API_MODULES.angular, app: 'web' },
  react: { ...API_MODULES.react, app: 'web' },
  nest: { ...API_MODULES.nest, app: 'api' },
  hono: { kind: 'foundation', category: 'framework-api', provides: ['framework:hono', 'api'], app: 'api' },
  appless: { kind: 'foundation', category: 'framework-api', provides: ['framework:appless', 'api'] },
  ngcharts: { category: 'charts', requires: ['framework:angular'] },
};

const MONOREPO_BASE = ['core', 'angular', 'tailwind', 'lucide', 'ngcharts', 'nest', 'drizzle'];

test('in a monorepo every web framework meets every API framework: the base with both swapped, minus what needed the old ones', () => {
  const root = fixtureRoot(MONOREPO_MODULES, API_CATEGORIES);
  const cases = matrixCases({
    categories: loadCatalog(root),
    catalog: loadModules(root),
    base: MONOREPO_BASE,
    baseTopology: 'monorepo',
    spec: NO_SPEC,
  });
  const combined = cases.find((entry) => entry.id === 'with-react-hono');

  assert.deepEqual(combined?.modules, ['core', 'tailwind', 'lucide', 'drizzle', 'react', 'hono']);
  assert.equal(combined?.topology, 'monorepo');
  assert.equal(combined?.kind, 'framework');
  assert.equal(
    byId(cases, 'with-react-appless'),
    undefined,
    'a framework that owns no app is not swapped into a monorepo',
  );
});

test('a base with one framework category has no combined case', () => {
  assert.equal(
    generateWithApi().filter((entry) => entry.modules.includes('react') && entry.modules.includes('nest')).length,
    0,
  );
});

test('the real catalog: every web framework has a monorepo case with every API framework', () => {
  const cases = selectCases(EXAMPLE_ROOT, undefined).filter((entry) => entry.topology === 'monorepo');
  const owners = loadCatalog(EXAMPLE_ROOT)
    .filter((category) => category.pivot === true)
    .map((category) => category.options.filter((option) => option.app !== undefined).map((option) => option.id));
  const combinations = owners.reduce<string[][]>(
    (all, ids) => all.flatMap((prefix) => ids.map((id) => [...prefix, id])),
    [[]],
  );
  assert.ok(owners.length >= 2, 'the monorepo has a web and an API framework category');

  const missing = combinations
    .filter((combination) => !cases.some((entry) => combination.every((id) => entry.modules.includes(id))))
    .map((combination) => combination.join(' + '));
  assert.deepEqual(missing, []);
});

const writeIn = (root: string, path: string, text: string): void => {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
};

const setPackages = (root: string, versions: { dummy: string; other: string }): void => {
  const manifest = JSON.parse(readFileSync(join(root, FILE.versions), 'utf8'));
  const entry = (resolved: string, templateValue: string): Record<string, string> => ({
    channel: 'latest-stable',
    source: 'npm',
    resolved,
    resolvedAt: '2026-09-24',
    templateValue,
  });
  manifest.packages = { dummy: entry(versions.dummy, 'dummyVersion'), other: entry(versions.other, 'otherVersion') };
  writeFileSync(join(root, FILE.versions), JSON.stringify(manifest));
};

test('a fingerprint moves with what a case is built from, and with nothing else', () => {
  const root = runnerRepo();
  writeIn(root, 'modules/tailwind/files/a.txt', 'tailwind {{dummyVersion}}');
  setPackages(root, { dummy: '1.0.0', other: '1.0.0' });
  const cases = selectCases(root, undefined);
  const entry = cases.find((candidate) => candidate.id === 'default');
  assert.ok(entry);
  const fingerprint = (engine = 'engine', id = 'default'): string =>
    fingerprinter(
      loadModules(root),
      loadVersions(root),
      engine,
    )(cases.find((candidate) => candidate.id === id) ?? entry);
  const first = fingerprint();

  assert.equal(fingerprint(), first, 'the same catalog gives the same fingerprint');
  setPackages(root, { dummy: '1.0.0', other: '2.0.0' });
  assert.equal(fingerprint(), first, 'a version nothing in the case reads does not move it');
  setPackages(root, { dummy: '2.0.0', other: '2.0.0' });
  assert.notEqual(fingerprint(), first, 'a version a template reads does');
  setPackages(root, { dummy: '1.0.0', other: '1.0.0' });
  assert.equal(fingerprint(), first);
  writeIn(root, 'modules/tailwind/files/a.txt', 'tailwind changed {{dummyVersion}}');
  assert.notEqual(fingerprint(), first, 'a module file does');
  writeIn(root, 'modules/tailwind/files/a.txt', 'tailwind {{dummyVersion}}');
  assert.notEqual(fingerprint('other engine'), first, 'the engine does');
  assert.notEqual(fingerprint('engine', 'with-chartjs'), first, 'another case is another fingerprint');
});

test('--changed runs what failed, never ran or was built from something that moved, and keeps the rest', async () => {
  const root = runnerRepo();
  writeIn(root, 'modules/tailwind/files/a.txt', 'tailwind');
  const ran: string[] = [];
  let chartsBroken = true;
  const exec: LoggedRunner = (_cwd, argv, log) => {
    if (argv.includes('create')) ran.push(argv[3] as string);
    return Promise.resolve(chartsBroken && log.includes('with-chartjs.verify') ? 1 : 0);
  };
  const options = { jobs: 1, keep: false, exec, probe: () => ({ ok: true, output: 'abc1234\n' }), changed: true };
  const every = selectCases(root, undefined).map((entry) => entry.id);
  const saved = (): string[] =>
    Object.keys(parseResults(readFileSync(join(root, FILE.matrixResults), 'utf8')).results).sort();
  const take = (): string[] => ran.splice(0).sort();

  await runMatrix(root, { ...options, stamp: 's1' });
  assert.deepEqual(take(), [...every].sort(), 'nothing ran before: everything runs');

  chartsBroken = false;
  await runMatrix(root, { ...options, stamp: 's2' });
  assert.deepEqual(take(), ['with-chartjs'], 'only what failed runs again');

  const idle = await runMatrix(root, { ...options, stamp: 's3' });
  assert.deepEqual([take(), idle.cases], [[], []], 'nothing moved: nothing runs');
  assert.deepEqual(saved(), [...every].sort());

  writeIn(root, 'modules/tailwind/files/a.txt', 'tailwind, edited');
  await runMatrix(root, { ...options, stamp: 's4' });
  const usingTailwind = selectCases(root, undefined)
    .filter((entry) => entry.modules.includes('tailwind'))
    .map((entry) => entry.id)
    .sort();
  assert.ok(usingTailwind.length > 0 && usingTailwind.length < every.length);
  assert.deepEqual(take(), usingTailwind, 'only the cases that install the edited module run');
  assert.deepEqual(saved(), [...every].sort(), 'the other results are kept');
});

const editManifest = (root: string, id: string, change: (manifest: Record<string, unknown>) => void): void => {
  const path = join(root, 'modules', id, FILE.module);
  const manifest = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
  change(manifest);
  writeFileSync(path, JSON.stringify(manifest));
};

const withAgentFiles = (root: string): void => {
  editManifest(root, 'tailwind', (manifest) => {
    manifest.files = [
      { path: 'src/a.ts', template: 'a.tpl', mode: 'seeded' },
      { path: 'AGENTS.md', mode: 'managed', assemble: 'markdown', blocks: ['rules.md', 'shared.md'] },
      { path: 'README.md', mode: 'seeded', assemble: 'markdown', blocks: ['shared.md'] },
      { path: '.claude/skills/x/SKILL.md', template: 'skill.tpl', mode: 'managed' },
      { path: 'docs/review.md', template: 'review.tpl', mode: 'seeded' },
    ];
  });
  for (const [path, text] of Object.entries({
    'files/a.tpl': 'code',
    'blocks/rules.md': 'rule',
    'blocks/shared.md': 'shared',
    'files/skill.tpl': 'skill',
    'files/review.tpl': 'review',
  })) {
    writeIn(root, `modules/tailwind/${path}`, text);
  }
};

test('a fingerprint ignores what only agents read and what only describes a module', () => {
  const root = runnerRepo();
  withAgentFiles(root);
  const entry = selectCases(root, undefined).find((candidate) => candidate.id === 'default');
  assert.ok(entry);
  const fingerprint = (): string => fingerprinter(loadModules(root), loadVersions(root), 'engine')(entry);
  const first = fingerprint();

  writeIn(root, 'modules/tailwind/blocks/rules.md', 'a stricter rule');
  writeIn(root, 'modules/tailwind/files/skill.tpl', 'a new skill');
  writeIn(root, 'modules/tailwind/files/review.tpl', 'a longer checklist');
  editManifest(root, 'tailwind', (manifest) => {
    manifest.history = [{ to: 'approved', at: '2026-11-21', by: 'test', reason: 'evidence' }];
    manifest.watch = ['something to look at'];
    manifest.bestFor = 'another sentence';
    (manifest.files as unknown[]).push({ path: 'CLAUDE.md', template: 'skill.tpl', mode: 'managed' });
  });
  assert.equal(fingerprint(), first, 'agent rules, skills, docs and descriptions do not move it');

  writeIn(root, 'modules/tailwind/blocks/shared.md', 'shared, edited');
  const shared = fingerprint();
  assert.notEqual(shared, first, 'a block that also reaches a file outside the agent ones does');
  writeIn(root, 'modules/tailwind/files/a.tpl', 'code, edited');
  assert.notEqual(fingerprint(), shared, 'a code template does');
  editManifest(root, 'tailwind', (manifest) => {
    manifest.requires = ['ui', 'lang:typescript'];
  });
  assert.notEqual(fingerprint(), shared, 'and so does the manifest that decides what is built');
});

test('the engine digest counts what create runs, declaration by declaration', () => {
  const root = mkdtempSync(join(tmpdir(), 'canon-engine-'));
  const sources = join(root, 'packages', 'cli', 'src');
  const src = (name: string, text: string): void => writeIn(root, `packages/cli/src/${name}`, text);
  src(
    'commands.ts',
    [
      "import { FILE, helper } from './shared.ts';",
      "import type { Shape } from './shapes.ts';",
      "import { messages } from './messages.ts';",
      "import { spread } from './reexport.ts';",
      'export const assertProjectName = (): string => FILE.state;',
      'export const selectionFromModules = (): string => helper();',
      'export const selectionFromRecipe = (): string => messages.create.done;',
      'export function createFromSelection(shape: Shape): Shape {',
      '  const values = { ...spread() };',
      '  return values.length === 0 ? shape : shape;',
      '}',
      'export function status(): string {',
      '  return messages.status.title;',
      '}',
      '',
    ].join('\n'),
  );
  src(
    'machine-flow.ts',
    [
      "import { messages } from './messages.ts';",
      'export const prepareMachine = (): string => {',
      '  const { create: words } = messages;',
      '  return words.done;',
      '};',
      '',
    ].join('\n'),
  );
  src(
    'shared.ts',
    [
      'const local = 1;',
      'export const helper = (): string => String(local);',
      'export const unused = 2;',
      'export const FILE = {',
      "  state: '.canon.json',",
      "  other: 'other.json',",
      '} as const;',
      '',
    ].join('\n'),
  );
  src('shapes.ts', 'export type Shape = number;\n');
  src('reexport.ts', "import { spread } from './spread.ts';\nexport { spread };\n");
  src('spread.ts', 'export const spread = (): string[] => [];\n');
  src(
    'messages.ts',
    "export const messages = {\n  create: {\n    done: 'Created',\n  },\n  status: {\n    title: 'Status',\n  },\n};\n",
  );
  src('catalog-command.ts', "import { helper } from './shared.ts';\nexport const catalog = helper;\n");

  assert.deepEqual([...engineParts(sources).keys()].sort(), [
    'commands.ts:',
    'commands.ts:assertProjectName',
    'commands.ts:createFromSelection',
    'commands.ts:selectionFromModules',
    'commands.ts:selectionFromRecipe',
    'machine-flow.ts:',
    'machine-flow.ts:prepareMachine',
    'messages.ts:',
    'messages.ts:messages.create',
    'reexport.ts:',
    'shared.ts:',
    'shared.ts:FILE.state',
    'shared.ts:helper',
    'shared.ts:local',
    'spread.ts:',
    'spread.ts:spread',
  ]);
  const first = engineDigest(sources);
  const unchanged = (why: string): void => assert.equal(engineDigest(sources), first, why);

  src('catalog-command.ts', "export const catalog = 'a command create never runs';\n");
  unchanged('a file create never reaches');
  src('shapes.ts', 'export type Shape = string;\n');
  unchanged('a type');
  src('shared.ts', readFileSync(join(root, 'packages/cli/src/shared.ts'), 'utf8').replace('unused = 2', 'unused = 3'));
  unchanged('a declaration create does not use, in a file it does');
  src(
    'shared.ts',
    readFileSync(join(root, 'packages/cli/src/shared.ts'), 'utf8').replace(
      "other.json'",
      "another.json',\n  added: 'new.json'",
    ),
  );
  unchanged('another key of an object create reads one key of, and a new key');
  src('messages.ts', readFileSync(join(root, 'packages/cli/src/messages.ts'), 'utf8').replace("'Status'", "'State'"));
  unchanged('a message of another command');
  src(
    'commands.ts',
    readFileSync(join(root, 'packages/cli/src/commands.ts'), 'utf8').replace(
      'return messages.status.title;',
      'return messages.status.title + "!";',
    ),
  );
  unchanged('a function of another command');

  src('shared.ts', readFileSync(join(root, 'packages/cli/src/shared.ts'), 'utf8').replace('local = 1', 'local = 2'));
  assert.notEqual(engineDigest(sources), first, 'a local a used function reads');
  const second = engineDigest(sources);
  src('messages.ts', readFileSync(join(root, 'packages/cli/src/messages.ts'), 'utf8').replace("'Created'", "'Done'"));
  assert.notEqual(engineDigest(sources), second, 'a message create prints');
  const third = engineDigest(sources);
  src(
    'shared.ts',
    readFileSync(join(root, 'packages/cli/src/shared.ts'), 'utf8').replace("'.canon.json'", "'.canon.yaml'"),
  );
  assert.notEqual(engineDigest(sources), third, 'the key of an object create reads');
});

test('--changed keeps evidence whose case is built the same as at the commit it ran, whatever its stored fingerprint', () => {
  const root = runnerRepo();
  withAgentFiles(root);
  writeIn(root, 'packages/cli/src/commands.ts', 'export const create = 1;\n');
  const git = (...args: string[]): string =>
    execFileSync('git', ['-C', root, '-c', 'user.name=test', '-c', 'user.email=test@example.com', ...args], {
      encoding: 'utf8',
    }).trim();
  git('init', '--quiet');
  git('add', '.');
  git('commit', '--quiet', '-m', 'catalog');
  const commit = git('rev-parse', '--short', 'HEAD');
  const cases = selectCases(root, undefined);
  const evidence = (dirty: boolean): void =>
    writeFileSync(
      join(root, FILE.matrixResults),
      JSON.stringify({
        schemaVersion: 1,
        results: Object.fromEntries(
          cases.map((entry) => [
            entry.id,
            {
              kind: entry.kind,
              modules: entry.modules,
              rigor: entry.rigor,
              topology: entry.topology,
              passed: true,
              at: '2026-11-20',
              canon: { commit, dirty },
              versions: {},
              fingerprint: 'computed by an older formula',
            },
          ]),
        ),
      }),
    );
  const changedIds = (): string[] =>
    selectCases(root, undefined, undefined, true)
      .map((entry) => entry.id)
      .sort();

  evidence(false);
  assert.deepEqual(changedIds(), [], 'same tree as the commit: nothing runs');

  writeIn(root, 'modules/tailwind/blocks/rules.md', 'a rule written after the run');
  assert.deepEqual(changedIds(), [], 'an agent rule written since does not make it run');

  writeIn(root, 'packages/cli/src/commands.ts', 'export const create = 2;\n');
  assert.deepEqual(changedIds(), cases.map((entry) => entry.id).sort(), 'the engine of create changed: all run');
  writeIn(root, 'packages/cli/src/commands.ts', 'export const create = 1;\n');

  writeIn(root, 'modules/tailwind/files/a.tpl', 'code written after the run');
  const usingTailwind = cases
    .filter((entry) => entry.modules.includes('tailwind'))
    .map((entry) => entry.id)
    .sort();
  assert.ok(usingTailwind.length > 0 && usingTailwind.length < cases.length);
  assert.deepEqual(changedIds(), usingTailwind, 'a code template changed: only its cases run');
  writeIn(root, 'modules/tailwind/files/a.tpl', 'code');

  evidence(true);
  assert.deepEqual(changedIds(), cases.map((entry) => entry.id).sort(), 'evidence from a dirty tree proves nothing');
});

test('every case of the real catalog has a fingerprint of its own, the monorepo ones included', () => {
  const cases = selectCases(EXAMPLE_ROOT, undefined);
  const fingerprints = currentFingerprints(EXAMPLE_ROOT, cases);

  assert.equal(fingerprints.size, cases.length);
  assert.equal(new Set(fingerprints.values()).size, cases.length, 'no two cases share one');
  assert.ok(cases.some((entry) => entry.topology === 'monorepo'));
});

test('the real catalog: every recipe is the default, a matrix base, or a case that creates it as it is', () => {
  const spec = loadMatrixSpec(EXAMPLE_ROOT);
  const uncovered = [...loadRecipes(EXAMPLE_ROOT).values()]
    .filter((recipe) => recipe.status !== 'rejected')
    .filter(
      (recipe) =>
        recipe.id !== 'default' &&
        !spec.bases.includes(recipe.id) &&
        !spec.extra.some((entry) => entry.base === recipe.id && entry.modules === undefined),
    )
    .map((recipe) => recipe.id);

  assert.deepEqual(uncovered, [], 'a recipe no matrix case creates has no evidence that it passes verify');
});

test('the real catalog: no matrix entry starts from a retired recipe', () => {
  const spec = loadMatrixSpec(EXAMPLE_ROOT);
  const retired = new Set(
    [...loadRecipes(EXAMPLE_ROOT).values()].filter((recipe) => recipe.status === 'rejected').map((recipe) => recipe.id),
  );
  const named = [
    ...spec.bases,
    ...spec.extra.flatMap((entry) => entry.base ?? []),
    ...spec.pairs.flatMap((entry) => entry.base ?? []),
  ].filter((id) => retired.has(id));

  assert.deepEqual(named, [], 'retire a recipe with canon catalog: it takes its matrix entries with it');
});
