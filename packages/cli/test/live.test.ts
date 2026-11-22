import { strict as assert } from 'node:assert';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ERROR_CODE, FILE } from '../src/constants.ts';
import { CanonError } from '../src/core.ts';
import type { LoggedRunner } from '../src/engine.ts';
import { loadLiveResults, missingEnv, runLive as runLiveLoudly } from '../src/live-run.ts';
import { loadModules } from '../src/modules.ts';
import { fixtureRoot } from './fixtures.ts';

const CATEGORIES = [
  { id: 'framework-web', title: 'Framework', area: 'web', order: 10, pivot: true, preselected: true },
  { id: 'charts', title: 'Charts', area: 'web', order: 40, preselected: false, requires: ['ui'] },
  { id: 'icons', title: 'Icons', area: 'web', order: 30, preselected: true, requires: ['ui'] },
];

const LIVE = [
  {
    name: 'hosted',
    case: 'with-chartjs',
    env: ['CHART_URL', 'CHART_KEY'],
    run: ['{{packageManager}}', 'run', 'live:charts'],
  },
];

const modules = (live: unknown): Record<string, Record<string, unknown>> => ({
  core: { kind: 'core', provides: ['lang:typescript'] },
  angular: { kind: 'foundation', category: 'framework-web', provides: ['framework:angular', 'ui'], recommended: true },
  lucide: { category: 'icons', requires: ['ui'], recommended: true },
  chartjs: { category: 'charts', requires: ['ui'], live },
});

function repo(live: unknown = LIVE): string {
  const root = fixtureRoot(modules(live), CATEGORIES);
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
      modules: ['core', 'angular', 'lucide'],
      asks: [],
    }),
  );
  return root;
}

// The runner reports on stdout, which the test runner also uses to talk to its child.
const runLive: typeof runLiveLoudly = async (...args) => {
  const write = process.stdout.write.bind(process.stdout);
  process.stdout.write = ((chunk: string | Uint8Array, ...rest: never[]): boolean =>
    typeof chunk === 'string' ? true : write(chunk, ...rest)) as typeof process.stdout.write;
  try {
    return await runLiveLoudly(...args);
  } finally {
    process.stdout.write = write;
  }
};

const probe = () => ({ ok: true, output: 'abc1234\n' });
const SET = { CHART_URL: 'https://example.test', CHART_KEY: 'a-secret-value-that-must-not-be-written' };

test('a live proof needs a name, a case, upper-case variables and a command, and names are unique', () => {
  const rejected = (live: unknown): void => {
    assert.throws(
      () => loadModules(repo(live)),
      (error: unknown) => error instanceof CanonError && error.code === ERROR_CODE.MODULE_INVALID,
    );
  };
  rejected([{ case: 'with-chartjs', env: ['A'], run: ['x'] }]);
  rejected([{ name: 'a', env: ['A'], run: ['x'] }]);
  rejected([{ name: 'a', case: 'c', env: [], run: ['x'] }]);
  rejected([{ name: 'a', case: 'c', env: ['lower'], run: ['x'] }]);
  rejected([{ name: 'a', case: 'c', env: ['A'], run: [] }]);
  rejected([
    { name: 'a', case: 'c', env: ['A'], run: ['x'] },
    { name: 'a', case: 'c', env: ['B'], run: ['x'] },
  ]);
  assert.equal(loadModules(repo()).get('chartjs')?.live?.[0]?.name, 'hosted');
});

test('a variable that is empty counts as missing', () => {
  const entry = { module: 'chartjs', ...LIVE[0] } as Parameters<typeof missingEnv>[0];
  assert.deepEqual(missingEnv(entry, { CHART_URL: 'x', CHART_KEY: '' }), ['CHART_KEY']);
  assert.deepEqual(missingEnv(entry, {}), ['CHART_URL', 'CHART_KEY']);
  assert.deepEqual(missingEnv(entry, SET), []);
});

test('a proof without its variables is skipped, names what it lacks, runs nothing and leaves no evidence', async () => {
  const root = repo();
  const calls: string[][] = [];
  const exec: LoggedRunner = (_cwd, argv) => {
    calls.push(argv);
    return Promise.resolve(0);
  };

  const outcomes = await runLive(root, {
    keep: false,
    stamp: 's',
    env: { CHART_URL: 'https://example.test' },
    exec,
    probe,
  });

  assert.deepEqual(outcomes, [{ id: 'chartjs/hosted', status: 'skipped', missing: ['CHART_KEY'] }]);
  assert.equal(calls.length, 0);
  assert.equal(existsSync(join(root, FILE.liveResults)), false);
});

test('a proof with its variables creates the case, runs its rendered command in the project and records the date, never a value', async () => {
  const root = repo();
  const calls: { cwd: string; argv: string[]; env?: Record<string, string> }[] = [];
  const exec: LoggedRunner = (cwd, argv, _log, _timeout, env) => {
    calls.push({ cwd, argv, ...(env === undefined ? {} : { env }) });
    return Promise.resolve(0);
  };

  const outcomes = await runLive(root, { keep: true, stamp: 's', env: SET, exec, probe });
  assert.equal(calls[0]?.env, undefined, 'the create never sees the proof keys');
  assert.deepEqual(calls[1]?.env, { CHART_URL: SET.CHART_URL, CHART_KEY: SET.CHART_KEY });

  assert.deepEqual(outcomes, [{ id: 'chartjs/hosted', status: 'passed', missing: [] }]);
  assert.ok(calls[0]?.argv.includes('create') && calls[0].argv.includes('with-chartjs'));
  assert.deepEqual(calls[1]?.argv, ['pnpm', 'run', 'live:charts']);
  assert.ok(calls[1]?.cwd.endsWith(join('s', 'with-chartjs')));

  const text = readFileSync(join(root, FILE.liveResults), 'utf8');
  assert.equal(text.includes(SET.CHART_KEY), false);
  const saved = loadLiveResults(root).results['chartjs/hosted'];
  assert.equal(saved?.passed, true);
  assert.equal(saved?.case, 'with-chartjs');
  assert.equal(saved?.canon.commit, 'abc1234');
});

test('a failing proof is recorded with its step, and a failed create never reaches the command', async () => {
  const exec =
    (failing: 'create' | 'live'): LoggedRunner =>
    (_cwd, argv) =>
      Promise.resolve(failing === 'create' ? (argv.includes('create') ? 1 : 0) : argv.includes('live:charts') ? 1 : 0);

  const root = repo();
  const atLive = await runLive(root, { keep: true, stamp: 's', env: SET, exec: exec('live'), probe });
  assert.equal(atLive[0]?.failedStep, 'live');
  assert.equal(loadLiveResults(root).results['chartjs/hosted']?.passed, false);

  const calls: string[][] = [];
  const atCreate = await runLive(root, {
    keep: true,
    stamp: 't',
    env: SET,
    exec: (cwd, argv, log, timeout) => {
      calls.push(argv);
      return exec('create')(cwd, argv, log, timeout);
    },
    probe,
  });
  assert.equal(atCreate[0]?.failedStep, 'create');
  assert.equal(calls.length, 1);
});

test('a proof is checked even when it is skipped: its case must exist and include its module', async () => {
  const exec: LoggedRunner = () => Promise.resolve(0);
  const options = { keep: false, stamp: 's', env: {}, exec, probe };

  await assert.rejects(runLive(repo([{ ...LIVE[0], case: 'nope' }]), options), CanonError);
  await assert.rejects(
    runLive(repo([{ ...LIVE[0], case: 'default' }]), options),
    (error: unknown) => error instanceof CanonError && error.code === ERROR_CODE.MATRIX_INVALID,
  );
});

test('--only picks one module and a module that does not exist is refused', async () => {
  const root = repo();
  const exec: LoggedRunner = () => Promise.resolve(0);
  const options = { keep: false, stamp: 's', env: {}, exec, probe };

  assert.equal((await runLive(root, { ...options, only: 'chartjs' })).length, 1);
  assert.equal((await runLive(root, { ...options, only: 'lucide' })).length, 0);
  await assert.rejects(runLive(root, { ...options, only: 'nope' }), CanonError);
});

test('a later run keeps the evidence of proofs it did not run', async () => {
  const root = repo();
  const exec: LoggedRunner = () => Promise.resolve(0);
  await runLive(root, { keep: false, stamp: 's', env: SET, exec, probe });
  const before = loadLiveResults(root).results['chartjs/hosted'];

  await runLive(root, { keep: false, stamp: 't', env: {}, exec, probe });

  assert.deepEqual(loadLiveResults(root).results['chartjs/hosted'], before);
});
