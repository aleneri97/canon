import { strict as assert } from 'node:assert';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import type { ProjectState } from '../src/engine.ts';
import type { CanonModule } from '../src/modules.ts';
import type { PackageFile } from '../src/outdated.ts';
import { compareProject, projectPackages } from '../src/outdated.ts';
import type { ChannelEntry, VersionManifest } from '../src/versions.ts';

const entry = (resolved: string, extra: Partial<ChannelEntry> = {}): ChannelEntry => ({
  channel: 'latest-stable',
  source: 'npm',
  resolved,
  resolvedAt: '2026-11-20',
  ...extra,
});

const manifest = (overrides: Partial<VersionManifest> = {}): VersionManifest => ({
  schemaVersion: 1,
  checkedAt: '2026-11-20',
  runtime: { node: entry('26') },
  packageManager: { ...entry('12.18.0'), name: 'pnpm' },
  packages: {
    zod: entry('4.6.7'),
    typescript: entry('7.0.2', { candidates: ['6.0.3', '5.9.3'] }),
    '@angular/cli': entry('22.2.6'),
    knip: entry('6.44.2'),
  },
  holds: {},
  ...overrides,
});

const state = (modules: string[] = ['core-quality']): ProjectState => ({
  canonVersion: '0.1.0',
  createdAt: '2026-10-01',
  updatedAt: '2026-10-01',
  recipe: 'default',
  topology: 'single-app',
  answers: {},
  modules,
  files: {},
  ejected: [],
});

const mod = (id: string, status: CanonModule['status'], history: CanonModule['history'] = []): CanonModule =>
  ({
    id,
    status,
    history,
    files: [],
    provides: [],
    requires: [],
    conflicts: [],
    reason: '',
    dir: '',
    kind: 'addon',
    reviewedAt: '2026-11-20',
    reviewEvery: '3 months',
    watch: [],
  }) satisfies CanonModule;

const pkg = (where: string, json: Record<string, unknown>): PackageFile => ({ where, json });

const report = (
  packages: PackageFile[],
  options: {
    manifest?: VersionManifest;
    state?: ProjectState;
    catalog?: CanonModule[];
    nodeFile?: string;
    day?: string;
  } = {},
): ReturnType<typeof compareProject> =>
  compareProject({
    state: options.state ?? state(),
    manifest: options.manifest ?? manifest(),
    catalog: new Map((options.catalog ?? [mod('core-quality', 'approved')]).map((module) => [module.id, module])),
    packages,
    ...(options.nodeFile === undefined ? {} : { nodeFile: options.nodeFile }),
    day: options.day ?? '2026-11-20',
  });

test('a dependency is behind, ahead or the same by the exact version its range names, and the size of the gap is named', () => {
  const result = report([
    pkg('.', {
      dependencies: { zod: '^4.5.0', unknown: '1.0.0' },
      devDependencies: { knip: '~7.0.0', typescript: '7.0.2' },
    }),
  ]);

  assert.deepEqual(
    result.behind.map((finding) => [finding.name, finding.have, finding.want, finding.gap]),
    [['zod', '4.5.0', '4.6.7', 'minor']],
  );
  assert.deepEqual(
    result.ahead.map((finding) => [finding.name, finding.have]),
    [['knip', '7.0.0']],
    'a package canon does not choose is not compared at all',
  );
  assert.equal(result.behind.length + result.ahead.length + result.same, 3);
});

test('behind is sorted by the size of the gap first, then by name', () => {
  const result = report([pkg('.', { dependencies: { zod: '4.6.0', knip: '5.0.0', typescript: '7.0.0' } })]);

  assert.deepEqual(
    result.behind.map((finding) => [finding.gap, finding.name]),
    [
      ['major', 'knip'],
      ['patch', 'typescript'],
      ['patch', 'zod'],
    ],
  );
});

test('ranges that do not name one version are counted, not compared', () => {
  const result = report([
    pkg('.', {
      dependencies: { zod: 'workspace:*', knip: 'latest', typescript: '>=5 <7', '@angular/cli': '22' },
    }),
  ]);

  assert.equal(result.skipped, 4);
  assert.equal(result.behind.length + result.ahead.length + result.same, 0);
});

test('when the chosen modules bound a package, canon compares with the version it would pick, not its own number', () => {
  const bounded = manifest({
    constraints: {
      'core-quality': [
        { package: 'typescript', range: '<7', from: 'x', version: '1.0.0', reason: 'peer', derivedAt: '2026-11-20' },
      ],
    },
  });
  const result = report([pkg('.', { devDependencies: { typescript: '6.0.3' } })], { manifest: bounded });

  assert.equal(result.same, 1, 'the pick is 6.0.3, so a project on it is up to date');
  assert.equal(result.behind.length, 0);
  assert.equal(
    report([pkg('.', { devDependencies: { typescript: '6.0.3' } })]).behind[0]?.want,
    '7.0.2',
    'without the bound it is behind canon',
  );
});

test('an @angular package is compared with the version of the CLI', () => {
  const result = report([
    pkg('apps/web', { dependencies: { '@angular/core': '^22.2.0', '@angular/material': '22.2.6' } }),
  ]);

  assert.deepEqual(
    result.behind.map((finding) => [finding.name, finding.want, finding.where]),
    [['@angular/core', '22.2.6', 'apps/web']],
  );
  assert.equal(result.same, 1);
});

test('a held package says why canon itself is not on a newer one', () => {
  const held = manifest({ holds: { zod: { until: '4.7.0', reason: 'breaks parsing', createdAt: '2026-11-01' } } });
  const result = report([pkg('.', { dependencies: { zod: '4.5.0' } })], { manifest: held });

  assert.equal(result.behind[0]?.held, 'breaks parsing');
});

test('the Node major in .nvmrc and the package manager version are compared too', () => {
  const old = report([pkg('.', { packageManager: 'pnpm@12.6.0' })], { nodeFile: '24\n' });
  assert.deepEqual(old.node, { have: '24', want: '26' });
  assert.deepEqual(old.manager, { name: 'pnpm', have: '12.6.0', want: '12.18.0' });

  const current = report([pkg('.', { packageManager: 'pnpm@12.18.0' })], { nodeFile: '26\n' });
  assert.equal(current.node, undefined);
  assert.equal(current.manager, undefined);
  assert.equal(
    report([pkg('.', { packageManager: 'yarn@4.0.0' })]).manager,
    undefined,
    'another manager is not compared',
  );
});

test('modules that canon rejected since, or no longer has, are listed with the reason', () => {
  const result = report([pkg('.', {})], {
    state: state(['core-quality', 'old-tool', 'vanished']),
    catalog: [
      mod('core-quality', 'approved'),
      mod('old-tool', 'rejected', [{ to: 'rejected', at: '2026-11-10', by: 'x', reason: 'replaced by new-tool' }]),
    ],
  });

  assert.deepEqual(result.rejected, [{ id: 'old-tool', at: '2026-11-10', reason: 'replaced by new-tool' }]);
  assert.deepEqual(result.gone, ['vanished']);
});

test("the report carries how old canon's own versions are, so a comparison with stale numbers can be said so", () => {
  assert.equal(report([pkg('.', {})], { day: '2026-12-04' }).catalogAge, 14);
});

test('a monorepo reads the root, apps and packages; a single app only its root', () => {
  const root = mkdtempSync(join(tmpdir(), 'canon-outdated-'));
  for (const where of [
    'package.json',
    'apps/web/package.json',
    'apps/api/package.json',
    'packages/contracts/package.json',
  ]) {
    mkdirSync(dirname(join(root, where)), { recursive: true });
    writeFileSync(join(root, where), JSON.stringify({ name: where }));
  }
  mkdirSync(join(root, 'apps', 'docs-without-package'), { recursive: true });

  assert.deepEqual(
    projectPackages(root, 'monorepo').map((file) => file.where),
    ['.', 'apps/api', 'apps/web', 'packages/contracts'],
  );
  assert.deepEqual(
    projectPackages(root, 'single-app').map((file) => file.where),
    ['.'],
  );
});
