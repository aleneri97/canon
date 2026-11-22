import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { transitionChanges } from '../src/catalog-status.ts';
import { loadModules } from '../src/modules.ts';
import { EXAMPLE_ROOT } from './fixtures.ts';

const modules = loadModules(EXAMPLE_ROOT);
const get = (id: string) => {
  const found = modules.get(id);
  assert.ok(found, id);
  return found;
};

test('a transition is appended to the history and never overwrites it', () => {
  const module = get('framework-react-vite');
  const [change] = transitionChanges(module, 'approved', {
    at: '2026-10-01',
    by: 'Someone',
    reason: 'proved by a real create',
    context: { version: '8.1.0', stack: '', project: 'sandbox' },
  });

  assert.equal(change?.kind, 'patch-module');
  const set = change?.kind === 'patch-module' ? change.set : undefined;
  const history = (set?.history ?? []) as { to: string; context?: Record<string, string> }[];
  assert.equal(history.length, module.history.length + 1);
  assert.deepEqual(
    history.at(-1)?.context,
    { version: '8.1.0', project: 'sandbox' },
    'empty context fields are dropped',
  );
  assert.equal(set?.status, 'approved');
});
