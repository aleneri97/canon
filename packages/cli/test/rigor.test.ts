import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { capabilitiesFor, withAutoModules } from '../src/catalog.ts';
import { baseAnswers, buildPlan, selectionFromRecipe } from '../src/commands.ts';
import { selectionForSession, startSession } from '../src/menu.ts';
import { loadModules, resolveSelection } from '../src/modules.ts';
import { EXAMPLE_ROOT } from './fixtures.ts';

const project = (rigor: string, picks: string[] = ['core-quality', 'agent-workflow']) => {
  const catalog = loadModules(EXAMPLE_ROOT);
  const ids = withAutoModules(picks, catalog, rigor);
  const modules = resolveSelection(ids, catalog, capabilitiesFor([], rigor));
  const plan = buildPlan(modules, baseAnswers(EXAMPLE_ROOT, 'demo', { rigor }), capabilitiesFor(modules, rigor));
  const at = (path: string) => plan.find((entry) => entry.path === path);
  return { ids, plan, at };
};

const WORKFLOW = '.github/workflows/guards.yml';

test('experiment does not get the production guards', () => {
  const { ids, at } = project('experiment');

  assert.ok(!ids.includes('guards-production'));
  assert.equal(at(WORKFLOW), undefined);
  assert.doesNotMatch(at('AGENTS.md')?.content ?? '', /canon:block:required-tests/);
});

test('rigor reaches the selection from the menu and from a recipe', () => {
  const session = startSession(EXAMPLE_ROOT, 'default');
  assert.equal(selectionForSession(EXAMPLE_ROOT, 'demo', session).answers.rigor, 'experiment');

  session.set('project:rigor', 'production');
  assert.equal(selectionForSession(EXAMPLE_ROOT, 'demo', session).answers.rigor, 'production');

  assert.equal(selectionFromRecipe(EXAMPLE_ROOT, 'demo', 'default').answers.rigor, 'experiment');
});
