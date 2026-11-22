import { strict as assert } from 'node:assert';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { applyChanges } from '../src/catalog-changes.ts';
import { packageChanges } from '../src/catalog-packages.ts';
import { loadModules } from '../src/modules.ts';
import { loadVersions } from '../src/versions.ts';
import { fixtureRoot } from './fixtures.ts';

function repo(): string {
  const root = fixtureRoot({ widget: { packages: ['old-lib', 'shared-lib'] } }, []);
  writeFileSync(
    join(root, 'versions.json'),
    JSON.stringify({
      schemaVersion: 1,
      runtime: {},
      packageManager: {
        name: 'pnpm',
        channel: 'latest-stable',
        source: 'npm',
        resolved: '12.0.0',
        resolvedAt: '2026-01-01',
      },
      packages: {
        'old-lib': {
          channel: 'latest-stable',
          source: 'npm',
          resolved: '1.0.0',
          resolvedAt: '2026-01-01',
          templateValue: 'oldLibVersion',
        },
        'shared-lib': {
          channel: 'latest-stable',
          source: 'npm',
          resolved: '2.0.0',
          resolvedAt: '2026-01-01',
          templateValue: 'sharedLibVersion',
        },
      },
      holds: {},
    }),
  );
  return root;
}

test('a package nobody has an entry for gets one at the placeholder, and one that has an entry does not', () => {
  const root = repo();
  const module = loadModules(root).get('widget');
  assert.ok(module);

  const { changes, fresh, removed } = packageChanges(
    module,
    ['old-lib', 'shared-lib', 'brand-new'],
    loadVersions(root),
    'latest-minor',
  );

  assert.deepEqual(fresh, ['brand-new']);
  assert.deepEqual(removed, []);
  applyChanges(root, changes);
  assert.deepEqual(loadModules(root).get('widget')?.packages, ['old-lib', 'shared-lib', 'brand-new']);
  const entry = loadVersions(root).packages['brand-new'];
  assert.equal(entry?.resolved, '0.0.0');
  assert.equal(entry?.channel, 'latest-minor');
  assert.equal(entry?.templateValue, 'brandNewVersion');
});

test('a package taken off the list keeps its versions.json entry, and an empty list removes the field', () => {
  const root = repo();
  const module = loadModules(root).get('widget');
  assert.ok(module);

  const { changes, removed } = packageChanges(module, [], loadVersions(root), 'latest-minor');
  applyChanges(root, changes);

  assert.deepEqual(removed, ['old-lib', 'shared-lib']);
  assert.equal(JSON.parse(readFileSync(join(root, 'modules/widget/module.json'), 'utf8')).packages, undefined);
  assert.equal(loadVersions(root).packages['old-lib']?.resolved, '1.0.0');
});

test('a template value that another package already uses is made different, not written twice', () => {
  const root = repo();
  const module = loadModules(root).get('widget');
  assert.ok(module);
  const manifest = loadVersions(root);
  const taken = manifest.packages['old-lib'];
  assert.ok(taken);
  manifest.packages['new-lib-x'] = { ...taken, templateValue: 'brandNewVersion' };

  const { changes } = packageChanges(module, ['old-lib', 'shared-lib', 'brand-new'], manifest, 'latest-stable');
  const added = changes.find((change) => change.kind === 'add-packages');

  assert.ok(added);
  assert.equal((added.entries['brand-new'] as { templateValue: string }).templateValue, 'brandNewVersion2');
});
