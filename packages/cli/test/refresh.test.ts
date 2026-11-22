import { strict as assert } from 'node:assert';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { CanonError } from '../src/core.ts';
import type { CanonModule } from '../src/modules.ts';
import type { Fetcher, Finding } from '../src/refresh.ts';
import {
  applyConstraints,
  applyFindings,
  candidatesFrom,
  createFetchJson,
  deriveConstraints,
  findRefresh,
  hold,
  installedBy,
  isConstraintChange,
  proposeOne,
  refresh,
} from '../src/refresh.ts';
import type { VersionManifest } from '../src/versions.ts';
import { describe as describeVersions, loadVersions } from '../src/versions.ts';
import { fixtureRoot } from './fixtures.ts';

const COMMIT = '3d3c42e5aac5ba805825da76410c181273ba90b1';
const NEW_COMMIT = 'a'.repeat(40);
const DIGEST = 'sha256:b1934ee5f1c509618f2508e6eb47ee0d3520686341fec936f3b79331f9315667';

const entry = (source: string, resolved: string, extra: Record<string, string> = {}): Record<string, string> => ({
  channel: 'latest-stable',
  source,
  resolved,
  resolvedAt: '2026-04-02',
  ...extra,
});

const MANIFEST = {
  schemaVersion: 1,
  _comment: ['kept as is'],
  runtime: { node: { ...entry('endoflife.date/nodejs', '24'), channel: 'lts-active' } },
  packageManager: { name: 'pnpm', ...entry('npm:pnpm', '12.5.1') },
  packages: {
    '@biomejs/biome': entry('npm', '2.5.5', { templateValue: 'biomeVersion' }),
    knip: entry('npm', '6.38.0'),
    fresh: entry('npm', '0.0.0'),
    typescript: { ...entry('npm', '7.0.2'), channel: 'latest-minor' },
    '@angular/cli': entry('npm', '22.1.8', { templateValue: 'angularCliVersion' }),
  },
  tools: {
    'actions/checkout': entry('github:actions/checkout', '7.0.1', { pin: COMMIT }),
    'rhysd/actionlint': entry('github:rhysd/actionlint', '1.7.12', { pin: DIGEST }),
    semgrep: entry('pypi:semgrep', '1.177.0'),
    zizmor: entry('pypi:zizmor', '1.30.1'),
  },
  holds: { typescript: { until: '7.1', reason: 'Angular pins 6.0', createdAt: '2026-08-30' } },
} as unknown as VersionManifest;

const NODE_CYCLES = [
  { cycle: '26', lts: '2026-10-28', support: '2027-10-27', eol: '2029-04-30' },
  { cycle: '25', lts: false, support: '2026-04-01', eol: '2026-06-01' },
  { cycle: '24', lts: '2025-10-28', support: '2026-10-20', eol: '2028-04-30' },
  { cycle: '22', lts: '2024-10-29', support: '2025-10-21', eol: '2027-04-30' },
];

const LONG_AGO = '2026-09-01T00:00:00.000Z';

const RESPONSES: Record<string, unknown> = {
  'https://endoflife.date/api/nodejs.json': NODE_CYCLES,
  'https://registry.npmjs.org/pnpm/latest': { version: '12.6.0' },
  'https://registry.npmjs.org/@biomejs/biome/latest': { version: '2.5.14' },
  'https://registry.npmjs.org/knip/latest': { version: '6.38.0' },
  'https://registry.npmjs.org/fresh/latest': { version: '1.2.3' },
  'https://registry.npmjs.org/@angular/cli/latest': { version: '22.2.0' },
  'https://registry.npmjs.org/@angular/build/22.1.8': { peerDependencies: { typescript: '>=6.0 <6.1' } },
  'https://registry.npmjs.org/@angular/build/22.2.0': {
    peerDependencies: { typescript: '>=6.0 <6.2', vitest: '^4.0.8 || ^5.0.0' },
  },
  'https://registry.npmjs.org/pnpm': { time: { '12.6.0': LONG_AGO } },
  'https://registry.npmjs.org/@biomejs/biome': { time: { '2.5.14': LONG_AGO } },
  'https://registry.npmjs.org/fresh': { time: { '1.2.3': LONG_AGO } },
  'https://registry.npmjs.org/@angular/cli': { time: { '22.2.0': LONG_AGO } },
  'https://registry.npmjs.org/typescript': {
    'dist-tags': { latest: '8.0.0' },
    versions: { '6.0.3': {}, '7.0.1': {}, '7.0.2': {}, '7.0.3': {}, '7.1.0-dev.20260924.1': {}, '8.0.0': {} },
    time: { '7.0.3': LONG_AGO },
  },
  'https://api.github.com/repos/actions/checkout/releases/latest': { tag_name: 'v7.0.2' },
  'https://api.github.com/repos/actions/checkout/commits/v7.0.2': { sha: NEW_COMMIT },
  'https://api.github.com/repos/rhysd/actionlint/releases/latest': { tag_name: 'v1.7.13' },
  'https://pypi.org/pypi/semgrep/json': { info: { version: '1.178.0' } },
};

const fakeFetcher =
  (responses: Record<string, unknown> = RESPONSES): Fetcher =>
  async (url) => {
    if (!(url in responses)) throw new CanonError('SOURCE_FAILED', `${url} answered 404`);
    return responses[url];
  };

const byName = (findings: Finding[], name: string): Finding[] => findings.filter((finding) => finding.at.name === name);
const kinds = (findings: Finding[], name: string): string[] => byName(findings, name).map((finding) => finding.kind);

const DAY = '2026-09-24';

test('each entry is classified: change, current, held, upcoming, by hand or failed', async () => {
  const findings = await findRefresh(MANIFEST, { fetcher: fakeFetcher(), today: DAY });

  assert.deepEqual(kinds(findings, 'pnpm'), ['change']);
  assert.deepEqual(kinds(findings, '@biomejs/biome'), ['change']);
  assert.deepEqual(kinds(findings, 'knip'), ['current']);
  assert.deepEqual(kinds(findings, 'fresh'), ['change'], 'a 0.0.0 placeholder resolves like any other entry');
  assert.deepEqual(kinds(findings, 'typescript'), ['held']);
  assert.deepEqual(kinds(findings, 'node'), ['upcoming', 'current']);
  assert.deepEqual(kinds(findings, 'actions/checkout'), ['change']);
  assert.deepEqual(kinds(findings, 'rhysd/actionlint'), ['byHand']);
  assert.deepEqual(kinds(findings, 'semgrep'), ['change']);
  assert.deepEqual(kinds(findings, 'zizmor'), ['failed'], 'one failing source does not stop the rest');
});

test('node follows the active LTS: 24 today, 26 announced for 2026-10-28, 26 once that date passes', async () => {
  const before = await findRefresh(MANIFEST, { fetcher: fakeFetcher(), today: DAY });
  assert.deepEqual(byName(before, 'node')[0], {
    kind: 'upcoming',
    at: byName(before, 'node')[0]?.at,
    cycle: '26',
    from: '2026-10-28',
  });

  const after = await findRefresh(MANIFEST, { fetcher: fakeFetcher(), today: '2026-10-29' });
  const [change] = byName(after, 'node');
  assert.equal(change?.kind, 'change');
  assert.equal(change?.kind === 'change' ? change.to : undefined, '26');
});

test('lts-maintenance picks the newest LTS that left active support and is still alive', async () => {
  const manifest = structuredClone(MANIFEST);
  (manifest.runtime.node as { channel: string }).channel = 'lts-maintenance';
  (manifest.runtime.node as { resolved: string }).resolved = '20';

  const [finding] = byName(await findRefresh(manifest, { fetcher: fakeFetcher(), today: DAY }), 'node');
  assert.equal(finding?.kind === 'change' ? finding.to : finding?.kind, '22');
});

test('latest-minor stays in its major and ignores prereleases', async () => {
  const manifest = structuredClone(MANIFEST);
  manifest.holds = {};

  const [finding] = byName(await findRefresh(manifest, { fetcher: fakeFetcher(), today: DAY }), 'typescript');
  assert.equal(finding?.kind === 'change' ? finding.to : finding?.kind, '7.0.3', 'not 8.0.0, not 7.1.0-dev');
});

test('a hold freezes the version, and says when the version it waits for has shipped', async () => {
  const [waiting] = byName(await findRefresh(MANIFEST, { fetcher: fakeFetcher(), today: DAY }), 'typescript');
  assert.equal(waiting?.kind, 'held');
  assert.equal(waiting?.kind === 'held' ? waiting.released : undefined, true, 'latest is 8.0.0 >= 7.1');
  assert.equal(waiting?.kind === 'held' ? waiting.candidate : undefined, '7.0.3');

  const unreleased = {
    ...RESPONSES,
    'https://registry.npmjs.org/typescript': {
      'dist-tags': { latest: '7.0.2' },
      versions: { '7.0.2': {}, '7.1.0-dev.20260924.1': {} },
    },
  };
  const [held] = byName(await findRefresh(MANIFEST, { fetcher: fakeFetcher(unreleased), today: DAY }), 'typescript');
  assert.equal(held?.kind === 'held' ? held.released : undefined, false, 'a 7.1 prerelease is not 7.1');
});

test('a hold written for a version that broke is over only when a newer version can be applied', async () => {
  const brokenAt = (until: string) => {
    const manifest = structuredClone(MANIFEST);
    manifest.holds = { typescript: { until, reason: 'broke a case', createdAt: '2026-08-30', broken: true } };
    return manifest;
  };
  const released = async (until: string) => {
    const [finding] = byName(await findRefresh(brokenAt(until), { fetcher: fakeFetcher(), today: DAY }), 'typescript');
    return finding?.kind === 'held' ? finding.released : undefined;
  };

  assert.equal(await released('7.0.2'), true, 'the channel offers 7.0.3, newer than the version that broke');
  assert.equal(await released('7.0.3'), false, 'the version that broke is still the newest the channel offers');
  assert.equal(await released('7.0.4'), false, 'a version the channel does not offer yet');
});

test('a GitHub commit pin follows the new tag; an image digest pin is left for a person', async () => {
  const findings = await findRefresh(MANIFEST, { fetcher: fakeFetcher(), today: DAY });
  const [checkout] = byName(findings, 'actions/checkout');

  assert.equal(checkout?.kind === 'change' ? checkout.pin : undefined, NEW_COMMIT);
  assert.equal(checkout?.kind === 'change' ? checkout.to : undefined, '7.0.2', 'the v prefix is dropped');
});

test('a release younger than pnpm accepts is not proposed: the newest old enough one is, or nothing', async () => {
  const now = Date.parse('2026-10-02T12:00:00Z');
  const responses = {
    ...RESPONSES,
    'https://registry.npmjs.org/pnpm': { time: { '12.5.1': LONG_AGO, '12.6.0': '2026-10-02T09:00:00.000Z' } },
    'https://registry.npmjs.org/@biomejs/biome/latest': { version: '2.5.16' },
    'https://registry.npmjs.org/@biomejs/biome': {
      time: {
        created: LONG_AGO,
        modified: '2026-10-02T06:00:00.000Z',
        '2.5.14': '2026-09-20T00:00:00.000Z',
        '2.5.15': '2026-10-01T10:00:00.000Z',
        '2.5.16': '2026-10-02T06:00:00.000Z',
        '2.5.17-beta.1': '2026-09-01T00:00:00.000Z',
      },
    },
  };
  const findings = await findRefresh(MANIFEST, { fetcher: fakeFetcher(responses), today: DAY, now });
  const [biome] = byName(findings, '@biomejs/biome');

  assert.deepEqual(kinds(findings, 'pnpm'), ['current'], 'nothing old enough is newer than what is resolved');
  assert.equal(biome?.kind === 'change' ? biome.to : undefined, '2.5.15', 'the newest release a day old, not 2.5.16');
});

test('a release is proposed once it is a day old, and the age of a prerelease never counts', async () => {
  const at = (iso: string) => ({
    ...RESPONSES,
    'https://registry.npmjs.org/pnpm': { time: { '12.6.0': iso } },
  });
  const proposed = async (iso: string, now: string): Promise<string[]> =>
    kinds(await findRefresh(MANIFEST, { fetcher: fakeFetcher(at(iso)), today: DAY, now: Date.parse(now) }), 'pnpm');

  assert.deepEqual(await proposed('2026-10-01T12:00:00.000Z', '2026-10-02T11:59:59Z'), ['current']);
  assert.deepEqual(await proposed('2026-10-01T12:00:00.000Z', '2026-10-02T12:00:00Z'), ['change']);
});

test('when the publish date cannot be read the package is reported, never proposed unchecked', async () => {
  const { 'https://registry.npmjs.org/pnpm': _gone, ...without } = RESPONSES;
  const findings = await findRefresh(MANIFEST, { fetcher: fakeFetcher(without), today: DAY });

  assert.deepEqual(kinds(findings, 'pnpm'), ['failed']);
  assert.deepEqual(kinds(findings, 'knip'), ['current'], 'the rest is unaffected');
});

test('a registry whose latest moved back is not a reason to downgrade', async () => {
  const older = { ...RESPONSES, 'https://registry.npmjs.org/pnpm/latest': { version: '12.4.0' } };
  assert.deepEqual(kinds(await findRefresh(MANIFEST, { fetcher: fakeFetcher(older), today: DAY }), 'pnpm'), [
    'current',
  ]);
});

test('an unknown source or an unsupported channel is reported, not guessed', async () => {
  const manifest = structuredClone(MANIFEST);
  manifest.packages.odd = { channel: 'latest-stable', source: 'test', resolved: '1.0.0', resolvedAt: DAY };
  manifest.tools = { semgrep: { channel: 'latest-minor', source: 'pypi:semgrep', resolved: '1.0.0', resolvedAt: DAY } };

  const findings = await findRefresh(manifest, { fetcher: fakeFetcher(), today: DAY });
  assert.deepEqual(kinds(findings, 'odd'), ['failed']);
  assert.deepEqual(kinds(findings, 'semgrep'), ['failed']);
});

test('applying writes resolved, resolvedAt and the new pin; held, by-hand and failed entries stay put', async () => {
  const findings = await findRefresh(MANIFEST, { fetcher: fakeFetcher(), today: DAY });
  const next = applyFindings(MANIFEST, findings, DAY);

  assert.equal(next.packageManager.resolved, '12.6.0');
  assert.equal(next.packageManager.resolvedAt, DAY);
  assert.equal(next.packages['@biomejs/biome']?.templateValue, 'biomeVersion', 'other fields survive');
  assert.equal(next.tools?.['actions/checkout']?.pin, NEW_COMMIT);
  assert.equal(next.tools?.['rhysd/actionlint']?.resolved, '1.7.12');
  assert.equal(next.packages.typescript?.resolved, '7.0.2');
  assert.equal(next.tools?.zizmor?.resolved, '1.30.1');
  assert.deepEqual((next as unknown as { _comment: string[] })._comment, ['kept as is']);
  assert.equal(MANIFEST.packageManager.resolved, '12.5.1', 'the original is not mutated');
});

const ALSO = { '@angular/build': '{{angularCliVersion}}' };

function root(manifest: VersionManifest = MANIFEST): string {
  const dir = fixtureRoot({ 'framework-x': { alsoInstalls: ALSO } }, []);
  writeFileSync(join(dir, 'versions.json'), JSON.stringify(manifest));
  return dir;
}

const moduleWith = (alsoInstalls: Record<string, string>, extra: Record<string, unknown> = {}): CanonModule =>
  ({ id: 'framework-x', alsoInstalls, ...extra }) as CanonModule;

const read = (dir: string): string => readFileSync(join(dir, 'versions.json'), 'utf8');

test('refresh without --write and without a terminal only shows the diff', async () => {
  const dir = root();
  const before = read(dir);

  await refresh(dir, { write: false, fetcher: fakeFetcher(), today: DAY });

  assert.equal(read(dir), before);
});

test('refresh writes when told to, or when the person confirms, and the result still loads', async () => {
  const declined = root();
  await refresh(declined, { write: false, fetcher: fakeFetcher(), today: DAY, confirm: async () => false });
  assert.equal(loadVersions(declined).packageManager.resolved, '12.5.1');

  const confirmed = root();
  await refresh(confirmed, { write: false, fetcher: fakeFetcher(), today: DAY, confirm: async () => true });
  assert.equal(loadVersions(confirmed).packageManager.resolved, '12.6.0');

  const written = root();
  await refresh(written, { write: true, fetcher: fakeFetcher(), today: DAY });
  assert.equal(loadVersions(written).packages['@biomejs/biome']?.resolved, '2.5.14');
  assert.deepEqual(loadVersions(written).holds, MANIFEST.holds);
  assert.equal(loadVersions(written).checkedAt, DAY, 'a refresh that is written records the day it looked');
  assert.equal(loadVersions(declined).checkedAt, undefined, 'one that is declined records nothing');
});

test('a refresh that finds nothing still records the day it looked, but only when asked to write', async () => {
  const current = (): string => {
    const dir = fixtureRoot({}, []);
    const pinned = { channel: 'pinned', source: 'x', resolved: '1.0.0', resolvedAt: '2026-01-01' };
    writeFileSync(
      join(dir, 'versions.json'),
      JSON.stringify({
        schemaVersion: 1,
        runtime: {},
        packageManager: { name: 'pnpm', ...pinned },
        packages: { x: pinned },
        holds: {},
      }),
    );
    return dir;
  };

  const looked = current();
  await refresh(looked, { write: true, fetcher: fakeFetcher(), today: DAY, modules: [] });
  assert.equal(loadVersions(looked).checkedAt, DAY);

  const readOnly = current();
  await refresh(readOnly, { write: false, fetcher: fakeFetcher(), today: DAY, modules: [] });
  assert.equal(loadVersions(readOnly).checkedAt, undefined);
});

test('hold adds, replaces and releases a hold, dated today', () => {
  const dir = root();

  hold(dir, 'pnpm', { until: '13', reason: 'wait for the store migration', release: false, today: DAY });
  assert.deepEqual(loadVersions(dir).holds.pnpm, {
    until: '13',
    reason: 'wait for the store migration',
    createdAt: DAY,
  });

  hold(dir, 'pnpm', { until: '13.1', reason: 'still waiting', release: false, today: DAY });
  assert.equal(loadVersions(dir).holds.pnpm?.until, '13.1');

  hold(dir, 'pnpm', { release: true });
  assert.equal(loadVersions(dir).holds.pnpm, undefined);
  assert.ok(loadVersions(dir).holds.typescript, 'other holds are untouched');
});

test('hold refuses an unknown package, a missing until or reason, and an until that is not a version', () => {
  const dir = root();
  const code = (expected: string) => (error: unknown) => error instanceof CanonError && error.code === expected;

  assert.throws(() => hold(dir, 'nope', { until: '1', reason: 'x', release: false }), code('HOLD_UNKNOWN'));
  assert.throws(() => hold(dir, 'pnpm', { reason: 'x', release: false }), code('ARG_MISSING'));
  assert.throws(() => hold(dir, 'pnpm', { until: '13', release: false }), code('ARG_MISSING'));
  assert.throws(() => hold(dir, 'pnpm', { until: 'soon', reason: 'x', release: false }), code('ARG_INVALID'));
  assert.equal(read(dir), JSON.stringify(MANIFEST), 'nothing was written');
});

test('what a module installs becomes constraints read from the exact version the manifest resolves', async () => {
  const [derived] = await deriveConstraints([moduleWith(ALSO)], MANIFEST, fakeFetcher());
  assert.deepEqual(derived, {
    kind: 'derived',
    module: 'framework-x',
    package: 'typescript',
    from: '@angular/build',
    version: '22.1.8',
    range: '>=6.0 <6.1',
  });

  const next = applyConstraints(MANIFEST, derived === undefined ? [] : [derived], DAY);
  assert.deepEqual(next.constraints, {
    'framework-x': [
      {
        package: 'typescript',
        range: '>=6.0 <6.1',
        from: '@angular/build',
        version: '22.1.8',
        reason: '@angular/build 22.x requires typescript >=6.0 <6.1',
        derivedAt: DAY,
      },
    ],
  });
  assert.equal(MANIFEST.constraints, undefined, 'the original is not mutated');
});

test('the packages a module lists and the packages of its variants are read too, not only alsoInstalls', () => {
  const module = moduleWith(ALSO, {
    packages: ['knip', 'not-in-versions'],
    variants: { 'framework:angular': 'fresh' },
  });

  assert.deepEqual(installedBy(module, MANIFEST), [
    { name: 'knip', version: '6.38.0' },
    { name: 'fresh', version: '0.0.0' },
    { name: '@angular/build', version: '22.1.8' },
  ]);
});

test('peers on packages canon does not choose are ignored, and one range on several @angular packages is one constraint', async () => {
  const fetcher = fakeFetcher({
    'https://registry.npmjs.org/lib/1.0.0': {
      peerDependencies: {
        rxjs: '^7',
        '@angular/common': '^22.0.0',
        '@angular/core': '^22.0.0',
        '@angular/router': '^22.0.0',
        '@angular/ssr': '^22.2.0',
        typescript: '>=6',
      },
    },
  });
  const manifest = {
    ...MANIFEST,
    packages: { ...MANIFEST.packages, lib: entry('npm', '1.0.0') },
  } as unknown as VersionManifest;
  const found = await deriveConstraints([moduleWith({}, { packages: ['lib'] })], manifest, fetcher);

  assert.deepEqual(
    found
      .flatMap((derivation) => (derivation.kind === 'derived' ? [`${derivation.package} ${derivation.range}`] : []))
      .sort(),
    ['@angular/core ^22.0.0', '@angular/ssr ^22.2.0', 'typescript >=6'],
  );
});

test('an unchanged range keeps its date, a failed source keeps its last ranges, and an undeclared one is dropped', async () => {
  const known = {
    package: 'typescript',
    range: '>=6.0 <6.1',
    from: '@angular/build',
    version: '22.1.8',
    reason: 'old reason',
    derivedAt: '2026-08-01',
  };
  const manifest = { ...MANIFEST, constraints: { 'framework-x': [known], gone: [known] } };

  const same = await deriveConstraints([moduleWith(ALSO)], manifest, fakeFetcher());
  assert.deepEqual(
    same.map((derivation) => derivation.kind),
    ['derived', 'dropped'],
  );
  assert.deepEqual(applyConstraints(manifest, same, DAY).constraints, { 'framework-x': [known] });

  const failing = await deriveConstraints([moduleWith({ '@angular/build': '99.0.0' })], manifest, fakeFetcher());
  assert.equal(failing[0]?.kind, 'failed');
  assert.deepEqual(applyConstraints(manifest, failing, DAY).constraints?.['framework-x'], [known]);

  const noPeer = await deriveConstraints([moduleWith({ lodash: '1.0.0' })], MANIFEST, fakeFetcher());
  assert.equal(noPeer[0]?.kind, 'failed', 'a package the source cannot read is reported, not invented');
});

test("candidates are the latest patch of each minor, never above canon's number, and only those a range accepts", () => {
  const published = ['5.9.3', '6.0.1', '6.0.3', '6.1.0', '7.0.1', '7.0.2', '7.0.3', '7.1.0-dev.1', '8.0.0'];

  assert.deepEqual(candidatesFrom(published, '7.0.2', ['>=6.0 <6.1']), ['6.0.3']);
  assert.deepEqual(
    candidatesFrom(published, '7.0.2', ['>=6.0']),
    ['7.0.2', '6.1.0', '6.0.3'],
    'majors 7 and 6 only, nothing above 7.0.2',
  );
  assert.deepEqual(candidatesFrom(published, '7.0.2', ['>=9']), []);
});

test('refresh derives from the version it is about to write, and writes constraints and candidates together', async () => {
  const dir = root();
  await refresh(dir, { write: true, fetcher: fakeFetcher(), today: DAY });
  const written = loadVersions(dir);

  assert.equal(written.packages['@angular/cli']?.resolved, '22.2.0');
  assert.equal(
    written.constraints?.['framework-x']?.[0]?.range,
    '>=6.0 <6.2',
    'from @angular/build 22.2.0, not 22.1.8',
  );
  assert.equal(written.packages.typescript?.resolved, '7.0.2', "the hold still decides canon's own TypeScript");
  assert.deepEqual(written.packages.typescript?.candidates, ['6.0.3'], 'what create may choose, offline');
  assert.equal(written.packages.knip?.candidates, undefined, 'a package nothing bounds has none');
});

test('a new, changed or dropped constraint counts as a change; the same range does not', () => {
  const base = { module: 'framework-x', package: 'typescript', from: '@angular/build', version: '22.2.0' };
  const failed = { kind: 'failed' as const, module: 'framework-x', from: '@angular/build', reason: '404' };
  assert.ok(isConstraintChange({ kind: 'derived', ...base, range: '>=6.0 <6.1' }));
  assert.ok(isConstraintChange({ kind: 'derived', ...base, range: '>=6.0 <6.2', previous: '>=6.0 <6.1' }));
  assert.ok(
    isConstraintChange({ kind: 'dropped', module: 'gone', package: 'typescript', from: 'x', previous: '>=6.0 <6.1' }),
  );
  assert.ok(!isConstraintChange({ kind: 'derived', ...base, range: '>=6.0 <6.1', previous: '>=6.0 <6.1' }));
  assert.ok(!isConstraintChange(failed));
});

const reply = (status: number, body: unknown = {}): Response => new Response(JSON.stringify(body), { status });

test('the fetcher retries a dropped connection and a 5xx, then answers', async () => {
  const outcomes = [new TypeError('fetch failed'), reply(503), reply(200, { ok: true })];
  let calls = 0;
  const fetchJson = createFetchJson({
    fetchImpl: async () => {
      const next = outcomes[calls++];
      if (next instanceof Error) throw next;
      return next as Response;
    },
    backoffMs: 0,
  });
  assert.deepEqual(await fetchJson('https://example.test/a', {}), { ok: true });
  assert.equal(calls, 3);
});

test('the fetcher does not retry an answer a second try cannot change', async () => {
  let calls = 0;
  const fetchJson = createFetchJson({
    fetchImpl: async () => {
      calls++;
      return reply(404);
    },
    backoffMs: 0,
  });
  await assert.rejects(fetchJson('https://example.test/missing', {}), CanonError);
  assert.equal(calls, 1);
});

test('the fetcher gives up after its retries and keeps the original failure', async () => {
  let calls = 0;
  const fetchJson = createFetchJson({
    fetchImpl: async () => {
      calls++;
      throw new TypeError('fetch failed');
    },
    retries: 2,
    backoffMs: 0,
  });
  await assert.rejects(fetchJson('https://example.test/a', {}), /fetch failed/);
  assert.equal(calls, 3, 'the first try and two retries');
});

test('the fetcher never has more requests in flight than its limit', async () => {
  let inFlight = 0;
  let peak = 0;
  const fetchJson = createFetchJson({
    fetchImpl: async () => {
      inFlight++;
      peak = Math.max(peak, inFlight);
      await new Promise((resume) => setTimeout(resume, 5));
      inFlight--;
      return reply(200, {});
    },
    concurrency: 3,
    backoffMs: 0,
  });
  await Promise.all(Array.from({ length: 20 }, (_, index) => fetchJson(`https://example.test/${index}`, {})));
  assert.equal(peak, 3);
  assert.equal(inFlight, 0);
});

test('installedBy keeps only the variants whose capability the project has, and all of them when none is given', () => {
  const manifest = {
    packages: { 'lucide-react': { resolved: '1.0.0' }, '@lucide/svelte': { resolved: '2.0.0' } },
  } as unknown as VersionManifest;
  const icons = {
    id: 'icons',
    variants: { 'framework:react': 'lucide-react', 'framework:sveltekit': '@lucide/svelte' },
  } as unknown as CanonModule;

  assert.deepEqual(
    installedBy(icons, manifest, new Set(['framework:sveltekit'])).map((item) => item.name),
    ['@lucide/svelte'],
  );
  assert.deepEqual(
    installedBy(icons, manifest).map((item) => item.name),
    ['lucide-react', '@lucide/svelte'],
  );
});

test('describe lists only the packages it is given, and every package when it is given none', () => {
  const manifest = {
    runtime: { node: { resolved: '24' } },
    packageManager: { name: 'pnpm', resolved: '12.8.1' },
    packages: { zod: { resolved: '4.6.5' }, vitest: { resolved: '5.0.3' } },
    holds: {},
  } as unknown as VersionManifest;

  assert.deepEqual(describeVersions(manifest, new Set(['zod'])), ['node 24  pnpm 12.8.1', 'zod 4.6.5']);
  assert.equal(describeVersions(manifest).length, 3);
});

const FRESH_GITHUB = 'https://api.github.com/repos/actions/checkout/releases/latest';

test('a GitHub release younger than the minimum age is seen but not proposed', async () => {
  const now = Date.parse('2026-09-24T12:00:00Z');
  const publishedAgo = (hours: number): string => new Date(now - hours * 3_600_000).toISOString();
  const findingsFor = async (hours: number): Promise<string[]> =>
    kinds(
      await findRefresh(MANIFEST, {
        fetcher: fakeFetcher({
          ...RESPONSES,
          [FRESH_GITHUB]: { tag_name: 'v7.0.2', published_at: publishedAgo(hours) },
        }),
        today: DAY,
        now,
      }),
      'actions/checkout',
    );

  assert.deepEqual(await findingsFor(2), ['current'], 'two hours old: wait');
  assert.deepEqual(await findingsFor(30), ['change'], 'a day and more: proposed');
});

test('what a registry answers must read as a version, and a commit id as forty hex digits', async () => {
  const failing = async (responses: Record<string, unknown>, name: string): Promise<string[]> =>
    kinds(await findRefresh(MANIFEST, { fetcher: fakeFetcher({ ...RESPONSES, ...responses }), today: DAY }), name);

  assert.deepEqual(
    await failing({ 'https://registry.npmjs.org/knip/latest': { version: '6.99.0"; rm -rf /' } }, 'knip'),
    ['failed'],
  );
  assert.deepEqual(
    await failing({ 'https://pypi.org/pypi/semgrep/json': { info: { version: 'latest' } } }, 'semgrep'),
    ['failed'],
  );
  assert.deepEqual(await failing({ [FRESH_GITHUB]: { tag_name: 'release-notes' } }, 'actions/checkout'), ['failed']);
  assert.deepEqual(
    await failing(
      { 'https://api.github.com/repos/actions/checkout/commits/v7.0.2': { sha: 'main' } },
      'actions/checkout',
    ),
    ['failed'],
  );
  assert.deepEqual(
    await failing({ [FRESH_GITHUB]: { tag_name: 'v7.0.2', published_at: 'yesterday-ish' } }, 'actions/checkout'),
    ['failed'],
  );
});

test('the fetcher abandons a request that never answers, then retries it like a dropped connection', async () => {
  let calls = 0;
  const fetchJson = createFetchJson({
    fetchImpl: (_url, init) => {
      calls++;
      if (calls === 1) {
        return new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new TypeError('aborted')));
        });
      }
      return Promise.resolve(reply(200, { ok: true }));
    },
    backoffMs: 0,
    timeoutMs: 20,
  });

  assert.deepEqual(await fetchJson('https://example.test/slow', {}), { ok: true });
  assert.equal(calls, 2);
});

test('versions.json is checked for shape when it is read, naming what is wrong', () => {
  const rootWith = (manifest: unknown): string => {
    const root = fixtureRoot({}, []);
    writeFileSync(join(root, 'versions.json'), JSON.stringify(manifest));
    return root;
  };
  const refused = (manifest: unknown, pattern: RegExp): void =>
    assert.throws(
      () => loadVersions(rootWith(manifest)),
      (error) => error instanceof CanonError && pattern.test(error.message),
    );
  const good = entry('npm', '1.2.3');

  assert.equal(loadVersions(rootWith({ schemaVersion: 1, packages: { a: good } })).packages.a?.resolved, '1.2.3');
  refused({ schemaVersion: 1, packages: { a: { ...good, resolved: '1.0.0 && x' } } }, /packages\.a.*not a version/);
  refused({ schemaVersion: 1, packages: { a: { ...good, channel: 'newest' } } }, /packages\.a.*channel/);
  refused({ schemaVersion: 1, packages: { a: { ...good, templateValue: 'a b' } } }, /templateValue/);
  refused({ schemaVersion: 1, packages: { a: { ...good, pin: 'abc def' } } }, /pin/);
  refused({ schemaVersion: 1, packages: { a: { ...good, candidates: ['x'] } } }, /candidates/);
  refused({ schemaVersion: 1, holds: { a: { until: '1.0.0' } } }, /holds\.a/);
  refused({ packages: {} }, /schemaVersion/);
  refused({ schemaVersion: 1, checkedAt: 'yesterday' }, /checkedAt/);
});

// A fetcher that remembers what it was asked, to show that `--only` looks at one package and nothing else.
const watching = (): { fetcher: Fetcher; asked: string[] } => {
  const asked: string[] = [];
  const inner = fakeFetcher();
  return {
    asked,
    fetcher: (url, headers) => {
      asked.push(url);
      return inner(url, headers);
    },
  };
};

test('--only looks at one package, applies only its change and does not mark the catalog as checked', async () => {
  const dir = root();
  const { fetcher, asked } = watching();

  await refresh(dir, { write: true, only: '@biomejs/biome', fetcher, today: DAY, modules: [] });

  const after = loadVersions(dir);
  assert.equal(after.packages['@biomejs/biome']?.resolved, '2.5.14');
  assert.equal(after.packageManager.resolved, '12.5.1', 'pnpm moved upstream and was not looked at');
  assert.equal(after.packages.knip?.resolved, '6.38.0');
  assert.equal(after.checkedAt, undefined, 'one package is not the catalog');
  assert.deepEqual(
    asked.filter((url) => !url.includes('@biomejs/biome')),
    [],
    'nothing else was asked for',
  );
});

test('--only refuses a package that is not in versions.json and leaves the file alone', async () => {
  const dir = root();
  const before = read(dir);

  await assert.rejects(
    refresh(dir, { write: true, only: 'nope', fetcher: fakeFetcher(), today: DAY, modules: [] }),
    (error: unknown) => error instanceof CanonError && error.code === 'ARG_INVALID',
  );
  assert.equal(read(dir), before);
});

test('a latest-minor package nobody has resolved starts at the newest stable release, then follows its major', async () => {
  const manifest = {
    ...MANIFEST,
    packages: {
      ...MANIFEST.packages,
      brandnew: { ...entry('npm', '0.0.0'), channel: 'latest-minor' },
    },
  } as unknown as VersionManifest;
  const responses = {
    ...RESPONSES,
    'https://registry.npmjs.org/brandnew/latest': { version: '3.4.5' },
    'https://registry.npmjs.org/brandnew': { time: { '3.4.5': LONG_AGO } },
  };
  const dir = root(manifest);

  await refresh(dir, { write: true, only: 'brandnew', fetcher: fakeFetcher(responses), today: DAY, modules: [] });

  const written = loadVersions(dir).packages.brandnew;
  assert.equal(written?.resolved, '3.4.5');
  assert.equal(written?.channel, 'latest-minor', 'the channel is the one it was given');
});

test("--only rebuilds the constraints of the modules that install the package and keeps everyone else's as they were", async () => {
  const theirs = {
    package: 'typescript',
    range: '>=5 <6',
    from: 'other-lib',
    version: '1.0.0',
    reason: 'other-lib 1.x requires typescript >=5 <6',
    derivedAt: '2026-08-01',
  };
  const manifest = { ...MANIFEST, constraints: { 'other-module': [theirs] } } as unknown as VersionManifest;
  const mine = moduleWith(ALSO, { packages: ['@angular/cli'] });
  const findings = await findRefresh(manifest, { fetcher: fakeFetcher(), today: DAY, only: '@angular/cli' });

  const { final, derivations } = await proposeOne(
    manifest,
    findings,
    [mine, moduleWith({}, { id: 'other-module' })],
    fakeFetcher(),
    DAY,
    '@angular/cli',
  );

  assert.equal(
    derivations.some((derivation) => derivation.kind === 'dropped' && derivation.module === 'other-module'),
    false,
    'a module that was not read is not reported as dropped',
  );
  assert.equal(final.packages['@angular/cli']?.resolved, '22.2.0');
  assert.deepEqual(
    final.constraints?.['other-module'],
    [theirs],
    'a module that does not install it keeps its constraints',
  );
  assert.equal(
    final.constraints?.['framework-x']?.[0]?.range,
    '>=6.0 <6.2',
    'the module that installs it is read again at the new version',
  );
});
