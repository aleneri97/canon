import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import type { VersionManifest } from '../src/versions.ts';
import { daysSinceCheck, guardsSummary, loadVersions, sharedSummary, withChecked } from '../src/versions.ts';
import { EXAMPLE_ROOT } from './fixtures.ts';

test("sharedSummary shows the minor a chosen module's constraint settles TypeScript on", () => {
  const manifest = loadVersions(EXAMPLE_ROOT);
  const own = manifest.packages.typescript as NonNullable<typeof manifest.packages.typescript>;
  manifest.packages.typescript = { ...own, resolved: '7.0.2', candidates: ['6.0.3'] };
  manifest.constraints = {
    'framework-x': [
      {
        package: 'typescript',
        range: '>=6.0 <6.1',
        from: 'x',
        version: '22.0.0',
        reason: 'x 22.x requires it',
        derivedAt: '2026-09-24',
      },
    ],
  };

  assert.equal(sharedSummary(manifest, ['core-quality', 'framework-x'])[0], 'TypeScript 6.0.x');
  assert.equal(
    sharedSummary(manifest, ['core-quality'])[0],
    'TypeScript 7.0.2',
    'a constraint of a module that was not chosen does not apply',
  );
});

test('sharedSummary carries no tool a module does not generate yet: no Vitest, no Zod', () => {
  const lines = sharedSummary(loadVersions(EXAMPLE_ROOT)).join(' ');

  assert.doesNotMatch(lines, /vitest/i);
  assert.doesNotMatch(lines, /\bzod\b/i);
});

test('experiment guards are Gitleaks (name only, no versions.json entry yet) and the real Knip number', () => {
  const manifest = loadVersions(EXAMPLE_ROOT);

  assert.equal(guardsSummary(manifest, 'experiment'), `Gitleaks · Knip ${manifest.packages.knip?.resolved}`);
});

const entryOn = (resolvedAt: string) => ({
  channel: 'latest-stable' as const,
  source: 'npm',
  resolved: '1.0.0',
  resolvedAt,
});

test('how old the catalog is: the day it was last checked, or failing that its newest entry, never negative', () => {
  const manifest: VersionManifest = {
    schemaVersion: 1,
    runtime: { node: entryOn('2026-10-01') },
    packageManager: { name: 'pnpm', ...entryOn('2026-10-10') },
    packages: { a: entryOn('2026-10-20') },
    holds: {},
  };

  assert.equal(daysSinceCheck(manifest, '2026-11-03'), 14, 'no checkedAt: the newest entry, 2026-10-20');
  assert.equal(daysSinceCheck({ ...manifest, checkedAt: '2026-11-01' }, '2026-11-03'), 2, 'checkedAt wins');
  assert.equal(
    daysSinceCheck({ ...manifest, checkedAt: '2026-12-01' }, '2026-11-03'),
    0,
    'a future day is not negative',
  );
  assert.equal(daysSinceCheck({ schemaVersion: 1, holds: {} } as unknown as VersionManifest, '2026-11-03'), undefined);
});

test('withChecked puts the day right after schemaVersion and replaces an earlier one', () => {
  const manifest = { schemaVersion: 1, checkedAt: '2026-01-01', packages: {}, holds: {} } as unknown as VersionManifest;

  assert.deepEqual(Object.keys(withChecked(manifest, '2026-11-03')), [
    'schemaVersion',
    'checkedAt',
    'packages',
    'holds',
  ]);
  assert.equal(withChecked(manifest, '2026-11-03').checkedAt, '2026-11-03');
});
