import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { capabilitiesFor, withAutoModules } from '../src/catalog.ts';
import { baseAnswers, buildPlan } from '../src/commands.ts';
import { selectionForSession, startSession } from '../src/menu.ts';
import { loadModules, resolveSelection } from '../src/modules.ts';
import { loadVersions } from '../src/versions.ts';
import { EXAMPLE_ROOT } from './fixtures.ts';

const catalog = loadModules(EXAMPLE_ROOT);

const AGENTS = 'agent-workflow';

const project = (picks: string[], rigor = 'experiment'): Map<string, string> => {
  const ids = withAutoModules(['core-quality', ...picks], catalog, rigor);
  const modules = resolveSelection(ids, catalog, capabilitiesFor([], rigor));
  const plan = buildPlan(modules, baseAnswers(EXAMPLE_ROOT, 'demo', { rigor }), capabilitiesFor(modules, rigor));
  return new Map(plan.map((entry) => [entry.path, entry.content]));
};

test('context7 runs at the versions.json version with no API key in the file', () => {
  const file = project([AGENTS]).get('.mcp.json') ?? '';
  const version = loadVersions(EXAMPLE_ROOT).tools?.['@upstash/context7-mcp']?.resolved;

  assert.ok(version, 'versions.json declares @upstash/context7-mcp');
  assert.ok(file.includes(`@upstash/context7-mcp@${version}`));
  assert.doesNotMatch(
    file,
    /api-key|API_KEY/i,
    'the key is a secret: it belongs in the environment, not a committed file',
  );
});

test('comments are almost none: only the why, an external constraint or a workaround with its exit', () => {
  const rules = project([AGENTS]).get('AGENTS.md') ?? '';

  assert.match(rules, /Comments: almost none/);
  assert.match(rules, /No JSDoc or TSDoc that repeats the name or the types/);
});

test('an API project also gets agents', () => {
  const ids = selectionForSession(EXAMPLE_ROOT, 'demo', startSession(EXAMPLE_ROOT, 'api')).modules;

  assert.ok(ids.includes(AGENTS));
});
