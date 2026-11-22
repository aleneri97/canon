import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { baseAnswers, buildPlan } from '../src/commands.ts';
import { loadModules, resolveSelection } from '../src/modules.ts';
import { EXAMPLE_ROOT } from './fixtures.ts';

const agents = (capabilities: string[]): { agents: string; claude: string } => {
  const modules = resolveSelection(['core-quality', 'agent-workflow'], loadModules(EXAMPLE_ROOT));
  const plan = buildPlan(modules, baseAnswers(EXAMPLE_ROOT, 'demo'), new Set(capabilities));
  const content = (path: string): string => plan.find((entry) => entry.path === path)?.content ?? '';
  return { agents: content('AGENTS.md'), claude: content('CLAUDE.md') };
};

test('CLAUDE.md is a one-line import: Claude Code reads AGENTS.md, not a second copy of it', () => {
  const { agents: a, claude } = agents(['ui']);

  assert.ok(a.length > 0);
  assert.equal(claude, '@AGENTS.md\n');
});

test('checkpoint precedence comes before the protocol it protects', () => {
  const { agents: text } = agents([]);

  assert.ok(text.indexOf('canon:block:precedence') > 0);
  assert.ok(text.indexOf('canon:block:precedence') < text.indexOf('canon:block:sessions'));
});
