import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { modulesInstalling, versionChanges } from '../src/failure-report.ts';
import type { VersionManifest } from '../src/versions.ts';

test('what moved between two snapshots is listed by name: changed, added and removed, nothing else', () => {
  const changes = versionChanges(
    { next: '16.3.8', zod: '4.6.7', gone: '1.0.0' },
    { next: '16.4.5', zod: '4.6.7', fresh: '2.0.0' },
  );

  assert.deepEqual(changes, [
    { name: 'fresh', from: undefined, to: '2.0.0' },
    { name: 'gone', from: '1.0.0', to: undefined },
    { name: 'next', from: '16.3.8', to: '16.4.5' },
  ]);
  assert.deepEqual(versionChanges({ a: '1' }, { a: '1' }), []);
});

test('only the modules of the case that install a package that moved are named', () => {
  const manifest = {
    packages: { next: { resolved: '16.4.5' }, zod: { resolved: '4.6.7' } },
  } as unknown as VersionManifest;
  const catalog = new Map([
    ['framework-next', { id: 'framework-next', packages: ['next'] }],
    ['validation-zod', { id: 'validation-zod', packages: ['zod'] }],
    ['core-quality', { id: 'core-quality' }],
  ]) as never;

  const touching = modulesInstalling(
    ['core-quality', 'framework-next', 'validation-zod', 'not-in-catalog'],
    catalog,
    manifest,
    [{ name: 'next', from: '16.3.8', to: '16.4.5' }],
  );

  assert.deepEqual(touching, ['framework-next']);
});
