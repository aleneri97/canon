import { strict as assert } from 'node:assert';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { CanonError } from '../src/core.ts';
import type { Fetcher } from '../src/refresh.ts';
import type { Change, Failure, Verifier } from '../src/refresh-verify.ts';
import { isMajorJump, reasonFrom, refreshVerify as refreshVerifyLoudly, splitMajors } from '../src/refresh-verify.ts';
import { compare } from '../src/semver.ts';

// The command reports on stdout, which the test runner also uses to talk to its child: text written there between
// two of its messages can corrupt one, and the file then fails at random.
const refreshVerify: typeof refreshVerifyLoudly = async (...args) => {
  const write = process.stdout.write.bind(process.stdout);
  process.stdout.write = ((chunk: string | Uint8Array, ...rest: never[]): boolean =>
    typeof chunk === 'string' ? true : write(chunk, ...rest)) as typeof process.stdout.write;
  try {
    return await refreshVerifyLoudly(...args);
  } finally {
    process.stdout.write = write;
  }
};

const OLD = '2026-09-01T00:00:00.000Z';
const DAY = '2026-10-03';

const entry = (resolved: string, channel = 'latest-stable') => ({
  channel,
  source: 'npm',
  resolved,
  resolvedAt: '2026-09-01',
});

const change = (name: string, from: string, to: string, channel = 'latest-stable'): Change =>
  ({ kind: 'change', at: { section: 'packages', name, entry: entry(from, channel) }, to }) as Change;

test('a major jump on latest-stable waits for --majors; a minor one, a latest-minor package and a placeholder do not', () => {
  assert.equal(isMajorJump(change('msw', '2.15.0', '3.0.1')), true);
  assert.equal(isMajorJump(change('biome', '2.5.5', '2.5.15')), false);
  assert.equal(isMajorJump(change('zod', '4.6.5', '5.0.0', 'latest-minor')), false);
  assert.equal(isMajorJump(change('fresh', '0.0.0', '1.2.3')), false);

  const changes = [change('msw', '2.15.0', '3.0.1'), change('biome', '2.5.5', '2.5.15')];
  assert.deepEqual(
    splitMajors(changes, false).apply.map((item) => item.at.name),
    ['biome'],
  );
  assert.deepEqual(
    splitMajors(changes, false).withheld.map((item) => item.at.name),
    ['msw'],
  );
  assert.deepEqual(
    splitMajors(changes, true).apply.map((item) => item.at.name),
    ['msw', 'biome'],
  );
});

test('the reason is the first line of the log that reads like an error, without colour codes', () => {
  const log = [
    '> verify',
    `${String.fromCharCode(27)}[91msrc/main.ts${String.fromCharCode(27)}[0m:9 - error TS2353: x`,
    'done',
  ];
  assert.equal(reasonFrom(log.join('\n')), 'src/main.ts:9 - error TS2353: x');
  assert.equal(reasonFrom('one\nlast line'), 'last line');
  assert.equal(reasonFrom(`error ${'x'.repeat(500)}`).length, 200);
});

// A catalog with only a versions.json: the cases and the verifier are injected, so no project is created.
function root(): string {
  const dir = mkdtempSync(join(tmpdir(), 'canon-verify-'));
  const pinned = { channel: 'pinned', source: 'x', resolved: '1', resolvedAt: '2026-09-01' };
  writeFileSync(
    join(dir, 'versions.json'),
    JSON.stringify({
      schemaVersion: 1,
      runtime: { node: pinned },
      packageManager: { name: 'pnpm', ...pinned },
      packages: { a: entry('1.0.0'), b: entry('2.0.0'), c: entry('3.0.0'), m: entry('2.5.0') },
      tools: {},
      holds: {},
    }),
  );
  return dir;
}

const RESPONSES: Record<string, unknown> = {
  'https://registry.npmjs.org/a/latest': { version: '1.1.0' },
  'https://registry.npmjs.org/a': { time: { '1.1.0': OLD } },
  'https://registry.npmjs.org/b/latest': { version: '2.1.0' },
  'https://registry.npmjs.org/b': { time: { '2.1.0': OLD } },
  'https://registry.npmjs.org/c/latest': { version: '3.1.0' },
  'https://registry.npmjs.org/c': { time: { '3.1.0': OLD } },
  'https://registry.npmjs.org/m/latest': { version: '3.0.0' },
  'https://registry.npmjs.org/m': { time: { '3.0.0': OLD } },
};

const fetcher: Fetcher = async (url) => {
  if (!(url in RESPONSES)) throw new CanonError('SOURCE_FAILED', `${url} answered 404`);
  return RESPONSES[url];
};

const read = (dir: string) => JSON.parse(readFileSync(join(dir, 'versions.json'), 'utf8'));

const options = (verifier: Verifier, extra: Record<string, unknown> = {}) => ({
  majors: false,
  dryRun: false,
  jobs: 1,
  fetcher,
  modules: [],
  today: DAY,
  stamp: 'test',
  cases: (changes: { name: string }[]) => ['default', ...changes.map((item) => `with-${item.name}`)],
  verifier,
  ...extra,
});

const failure = (reason: string): Failure => ({ id: 'default', step: 'verify', reason });

test('when every case passes, the changes are written and a major waits', async () => {
  const dir = root();
  const code = await refreshVerify(dir, options(async () => []) as never);
  const written = read(dir);

  assert.equal(code, 0);
  assert.deepEqual(
    ['a', 'b', 'c', 'm'].map((name) => written.packages[name].resolved),
    ['1.1.0', '2.1.0', '3.1.0', '2.5.0'],
  );
  assert.deepEqual(written.holds, {});
  assert.equal(written.checkedAt, DAY);
});

test('--majors tries the packages whose major changed too', async () => {
  const dir = root();
  await refreshVerify(dir, options(async () => [], { majors: true }) as never);

  assert.equal(read(dir).packages.m.resolved, '3.0.0');
});

test('a package that breaks a case is held with the reason, and the rest is applied', async () => {
  const dir = root();
  let runs = 0;
  const verifier: Verifier = async (manifest) => {
    runs += 1;
    return manifest.packages.b?.resolved === '2.1.0'
      ? [failure("src/main.ts:9 - error TS2353: 'onUnhandledRequest'")]
      : [];
  };

  const code = await refreshVerify(dir, options(verifier) as never);
  const written = read(dir);

  assert.equal(code, 0);
  assert.deepEqual(
    ['a', 'b', 'c'].map((name) => written.packages[name].resolved),
    ['1.1.0', '2.0.0', '3.1.0'],
    'b stays where it was, a and c move',
  );
  assert.equal(written.holds.b.until, '2.1.0');
  assert.equal(written.holds.b.broken, true, 'a hold written by verify is over when a newer version ships');
  assert.match(written.holds.b.reason, /refresh --verify: default failed at verify: .*onUnhandledRequest/);
  assert.ok(runs <= 12, `found it in a few runs (${runs})`);
});

test('a case that only one module runs can fail for a package outside it, and that package is held', async () => {
  const dir = root();
  const verifier: Verifier = async (manifest) =>
    manifest.packages.c?.resolved === '3.1.0' ? [{ id: 'with-a', step: 'create', reason: 'error: workspace' }] : [];

  assert.equal(await refreshVerify(dir, options(verifier) as never), 0);
  const written = read(dir);

  assert.equal(written.packages.c.resolved, '3.0.0');
  assert.equal(written.packages.a.resolved, '1.1.0');
  assert.equal(written.holds.c.until, '3.1.0');
});

test('a case that fails once and passes on the second run is not held against any package', async () => {
  const dir = root();
  let runs = 0;
  const flaky: Verifier = async () => {
    runs += 1;
    return runs === 1 ? [failure('error: socket hang up')] : [];
  };

  assert.equal(await refreshVerify(dir, options(flaky) as never), 0);
  assert.deepEqual(read(dir).holds, {});
  assert.equal(read(dir).packages.a.resolved, '1.1.0');
  assert.equal(runs, 2);
});

test('a case that fails with no change at all is not held against any package', async () => {
  const dir = root();
  const hostDown: Verifier = async () => [{ id: 'with-a', step: 'create', reason: 'error: template not found' }];

  assert.equal(await refreshVerify(dir, options(hostDown) as never), 0);
  const written = read(dir);

  assert.deepEqual(written.holds, {});
  assert.deepEqual(
    ['a', 'b', 'c'].map((name) => written.packages[name].resolved),
    ['1.1.0', '2.1.0', '3.1.0'],
  );
});

test('failures no single package explains write nothing and fail', async () => {
  const dir = root();
  const before = readFileSync(join(dir, 'versions.json'), 'utf8');
  const bothAtOnce: Verifier = async (manifest) =>
    manifest.packages.a?.resolved === '1.1.0' && manifest.packages.c?.resolved === '3.1.0'
      ? [failure('error: clash')]
      : [];

  assert.equal(await refreshVerify(dir, options(bothAtOnce) as never), 1);
  assert.equal(readFileSync(join(dir, 'versions.json'), 'utf8'), before);
});

test('a dry run says what it would check and runs nothing', async () => {
  const dir = root();
  const before = readFileSync(join(dir, 'versions.json'), 'utf8');
  const never: Verifier = async () => {
    throw new Error('the verifier must not run on a dry run');
  };

  assert.equal(await refreshVerify(dir, options(never, { dryRun: true }) as never), 0);
  assert.equal(readFileSync(join(dir, 'versions.json'), 'utf8'), before);
});

// b was held at 2.0.0 because 2.1.0 broke a case; `latest` is what the registry answers now.
function heldRoot(latest: string, hold: Record<string, unknown>): { dir: string; fetcher: Fetcher } {
  const dir = root();
  const manifest = read(dir);
  manifest.holds.b = { until: '2.1.0', reason: 'refresh --verify: default failed', createdAt: '2026-09-15', ...hold };
  writeFileSync(join(dir, 'versions.json'), JSON.stringify(manifest));
  const answers: Record<string, unknown> = {
    ...RESPONSES,
    'https://registry.npmjs.org/b/latest': { version: latest },
    'https://registry.npmjs.org/b': { time: { [latest]: OLD } },
  };
  return {
    dir,
    fetcher: async (url) => {
      if (!(url in answers)) throw new CanonError('SOURCE_FAILED', `${url} answered 404`);
      return answers[url];
    },
  };
}

test('a package held for a version that broke is tried again when a newer one ships, and the hold goes if it passes', async () => {
  const { dir, fetcher: registry } = heldRoot('2.2.0', { broken: true });

  assert.equal(await refreshVerify(dir, options(async () => [], { fetcher: registry }) as never), 0);
  const written = read(dir);

  assert.equal(written.packages.b.resolved, '2.2.0');
  assert.equal(written.holds.b, undefined);
});

test('when the newer version breaks too, the hold moves to it and the package stays where it was', async () => {
  const { dir, fetcher: registry } = heldRoot('2.2.0', { broken: true });
  const verifier: Verifier = async (manifest) =>
    manifest.packages.b?.resolved === '2.2.0' ? [failure('error: still broken')] : [];

  assert.equal(await refreshVerify(dir, options(verifier, { fetcher: registry }) as never), 0);
  const written = read(dir);

  assert.equal(written.packages.b.resolved, '2.0.0');
  assert.equal(written.holds.b.until, '2.2.0');
  assert.equal(written.holds.b.broken, true);
  assert.match(written.holds.b.reason, /still broken/);
});

test('while the newest version is the one that broke, the hold stays and nothing is retried', async () => {
  const { dir, fetcher: registry } = heldRoot('2.1.0', { broken: true });
  const tried: string[] = [];
  const verifier: Verifier = async (manifest) => {
    tried.push(manifest.packages.b?.resolved ?? '');
    return [];
  };

  assert.equal(await refreshVerify(dir, options(verifier, { fetcher: registry }) as never), 0);
  const written = read(dir);

  assert.equal(written.packages.b.resolved, '2.0.0');
  assert.equal(written.holds.b.until, '2.1.0');
  assert.ok(!tried.includes('2.1.0'));
});

test('a hold written by hand is never retried, whatever has shipped', async () => {
  const { dir, fetcher: registry } = heldRoot('2.2.0', {});

  assert.equal(await refreshVerify(dir, options(async () => [], { fetcher: registry }) as never), 0);
  const written = read(dir);

  assert.equal(written.packages.b.resolved, '2.0.0');
  assert.equal(written.holds.b.until, '2.1.0');
});

// b is at 2.0.0 and 2.1.0 is the newest; 2.0.1 to 2.0.4 sit in between.
function laddered(): { dir: string; fetcher: Fetcher } {
  const dir = root();
  const answers: Record<string, unknown> = {
    ...RESPONSES,
    'https://registry.npmjs.org/b': {
      time: Object.fromEntries(
        ['2.0.0', '2.0.1', '2.0.2', '2.0.3', '2.0.4', '2.1.0', '2.1.0-beta.1'].map((v) => [v, OLD]),
      ),
    },
  };
  return {
    dir,
    fetcher: async (url) => {
      if (!(url in answers)) throw new CanonError('SOURCE_FAILED', `${url} answered 404`);
      return answers[url];
    },
  };
}

test('a package that breaks at the newest version moves to the newest older one that passes, found by halving', async () => {
  const { dir, fetcher: registry } = laddered();
  const tried: string[] = [];
  const verifier: Verifier = async (manifest) => {
    const version = manifest.packages.b?.resolved ?? '';
    tried.push(version);
    return compare(version, '2.0.3') >= 0 ? [failure('error: broke at 2.0.3')] : [];
  };

  assert.equal(await refreshVerify(dir, options(verifier, { fetcher: registry }) as never), 0);
  const written = read(dir);

  assert.equal(written.packages.b.resolved, '2.0.2');
  assert.equal(written.holds.b.until, '2.1.0');
  assert.equal(written.holds.b.broken, true);
  assert.ok(!tried.includes('2.1.0-beta.1'), 'a prerelease is never tried');
  assert.ok(tried.filter((version) => /^2\.0\.[1-4]$/.test(version)).length <= 3, `halved, not walked (${tried})`);
});

test('when every older version breaks too, the package stays where it was and is held', async () => {
  const { dir, fetcher: registry } = laddered();
  const verifier: Verifier = async (manifest) =>
    compare(manifest.packages.b?.resolved ?? '0', '2.0.0') > 0 ? [failure('error: nothing above 2.0.0 works')] : [];

  assert.equal(await refreshVerify(dir, options(verifier, { fetcher: registry }) as never), 0);
  const written = read(dir);

  assert.equal(written.packages.b.resolved, '2.0.0');
  assert.equal(written.holds.b.until, '2.1.0');
});

const down: Fetcher = async (url) => {
  throw new CanonError('SOURCE_FAILED', `${url}: fetch failed`);
};

test('when no package can be checked, it says so and fails instead of "No change to verify"', async () => {
  const dir = root();
  let ran = false;
  const verifier: Verifier = async () => {
    ran = true;
    return [];
  };

  const code = await refreshVerify(dir, options(verifier, { fetcher: down }) as never);

  assert.equal(code, 1);
  assert.equal(ran, false);
  assert.deepEqual(read(dir).holds, {}, 'nothing is written');
});

test('a package that cannot be checked is reported, and the rest is verified as usual', async () => {
  const dir = root();
  const partial: Fetcher = async (url) => {
    if (url.includes('/c')) throw new CanonError('SOURCE_FAILED', `${url}: fetch failed`);
    return fetcher(url, {});
  };

  assert.equal(await refreshVerify(dir, options(async () => [], { fetcher: partial }) as never), 0);
  const written = read(dir);

  assert.equal(written.packages.a.resolved, '1.1.0');
  assert.equal(written.packages.c.resolved, '3.0.0', 'what could not be checked stays where it was');
});

test('a verify that finds nothing to change records the day it looked, except on a dry run', async () => {
  const latest: Record<string, string> = { a: '1.0.0', b: '2.0.0', c: '3.0.0', m: '2.5.0' };
  const unchanged: Fetcher = async (url) => ({ version: latest[url.split('/').at(-2) ?? ''] });
  const never: Verifier = async () => {
    throw new Error('nothing changed: nothing to verify');
  };

  const looked = root();
  assert.equal(await refreshVerify(looked, options(never, { fetcher: unchanged }) as never), 0);
  assert.equal(read(looked).checkedAt, DAY);

  const dry = root();
  assert.equal(await refreshVerify(dry, options(never, { fetcher: unchanged, dryRun: true }) as never), 0);
  assert.equal(read(dry).checkedAt, undefined);
});
