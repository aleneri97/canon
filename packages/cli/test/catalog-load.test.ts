import { strict as assert } from 'node:assert';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { loadCatalog } from '../src/catalog.ts';
import { loadModules } from '../src/modules.ts';
import { EXAMPLE_ROOT, fixtureRoot } from './fixtures.ts';

test('core-quality (no "category") appears in no category', () => {
  const allOptionIds = loadCatalog(EXAMPLE_ROOT).flatMap((category) => category.options.map((option) => option.id));

  assert.ok(!allOptionIds.includes('core-quality'), 'it is shared, not a pick');
});

test('agent-workflow does appear, in its own category', () => {
  const agentRules = loadCatalog(EXAMPLE_ROOT).find((category) => category.id === 'agent-rules');

  assert.ok(agentRules, 'the agent-rules category must exist');
  assert.deepEqual(
    agentRules.options.map((option) => option.id),
    ['agent-workflow'],
  );
});

const CATEGORY = { id: 'charts', title: 'Charts', area: 'web', order: 10, preselected: false };

test('a rejected module leaves the catalog but stays in loadModules', () => {
  const root = fixtureRoot(
    {
      'charts-recharts': {
        category: 'charts',
        status: 'rejected',
        history: [{ to: 'rejected', at: '2027-03-10', by: 'Ada Lovelace', reason: 'unmaintained' }],
      },
      'charts-chartjs': { category: 'charts' },
    },
    [CATEGORY],
  );

  const options = loadCatalog(root).flatMap((category) => category.options.map((option) => option.id));

  assert.deepEqual(options, ['charts-chartjs']);
  assert.ok(loadModules(root).has('charts-recharts'), 'canon why must still explain it in old projects');
});

test('a retired category is not offered, but its modules still load', () => {
  const root = fixtureRoot({ 'charts-chartjs': { category: 'charts' } }, [
    { ...CATEGORY, retired: { at: '2027-03-10', reason: 'no longer applies' } },
  ]);

  assert.deepEqual(loadCatalog(root), []);
  assert.ok(loadModules(root).has('charts-chartjs'));
});

test('a module without "files" loads: a library may only install packages', () => {
  const root = fixtureRoot({ 'charts-chartjs': { category: 'charts', packages: ['chart.js'] } }, [CATEGORY]);

  const module = loadModules(root).get('charts-chartjs');

  assert.deepEqual(module?.files, []);
  assert.deepEqual(module?.packages, ['chart.js']);
});

test('reviewedAt, reviewEvery and watch are required', () => {
  const root = fixtureRoot({ 'charts-chartjs': { category: 'charts' } }, [CATEGORY]);
  const manifest = join(root, 'modules', 'charts-chartjs', 'module.json');
  const { watch: _watch, ...withoutWatch } = JSON.parse(readFileSync(manifest, 'utf8'));
  writeFileSync(manifest, JSON.stringify(withoutWatch));

  assert.throws(() => loadModules(root), /missing field "watch"/);
});
