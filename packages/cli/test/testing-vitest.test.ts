import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { capabilitiesFor, withAutoModules } from '../src/catalog.ts';
import { baseAnswers, buildPlan } from '../src/commands.ts';
import { loadModules, resolveSelection } from '../src/modules.ts';
import { loadVersions } from '../src/versions.ts';
import { EXAMPLE_ROOT } from './fixtures.ts';

const catalog = loadModules(EXAMPLE_ROOT);

function build(ids: string[], existing: Record<string, string> = {}): ReturnType<typeof buildPlan> {
  const modules = resolveSelection(withAutoModules(ids, catalog, undefined), catalog);
  return buildPlan(
    modules,
    baseAnswers(EXAMPLE_ROOT, 'demo'),
    capabilitiesFor(modules, undefined),
    (path) => existing[path],
  );
}

const at = (plan: ReturnType<typeof buildPlan>, path: string) => plan.find((entry) => entry.path === path);

test('it enters on its own in any TypeScript project, without being a menu option', () => {
  assert.ok(withAutoModules(['core-quality'], catalog, undefined).includes('testing-vitest'));
  assert.equal(catalog.get('testing-vitest')?.auto, true);
});

test('without a framework it adds the runner, the test script and a first test that passes on its own', () => {
  const plan = build(['core-quality']);
  const pkg = JSON.parse(at(plan, 'package.json')?.content ?? '{}');

  assert.equal(pkg.scripts.test, 'vitest run');
  assert.equal(pkg.devDependencies.vitest, loadVersions(EXAMPLE_ROOT).packages.vitest?.resolved);
  assert.match(at(plan, 'src/index.test.ts')?.content ?? '', /from 'vitest'/);
  assert.equal(at(plan, 'src/index.test.ts')?.module, 'testing-vitest');
});
