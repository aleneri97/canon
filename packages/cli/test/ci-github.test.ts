import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { capabilitiesFor, withAutoModules } from '../src/catalog.ts';
import { baseAnswers, buildPlan } from '../src/commands.ts';
import { loadModules, resolveSelection } from '../src/modules.ts';
import { loadVersions } from '../src/versions.ts';
import { EXAMPLE_ROOT } from './fixtures.ts';

const catalog = loadModules(EXAMPLE_ROOT);
const WORKFLOW = '.github/workflows/ci.yml';

function workflowFor(ids: string[], rigor?: string): string | undefined {
  const modules = resolveSelection(withAutoModules(ids, catalog, rigor), catalog, capabilitiesFor([], rigor));
  const plan = buildPlan(modules, baseAnswers(EXAMPLE_ROOT, 'demo'), capabilitiesFor(modules, rigor), () => undefined);
  return plan.find((entry) => entry.path === WORKFLOW)?.content;
}

test('every project receives the workflow, whatever its rigor, without it being a menu option', () => {
  assert.equal(catalog.get('ci-github')?.auto, true);
  assert.match(workflowFor(['core-quality']) ?? '', /name: ci/);
  assert.match(workflowFor(['core-quality'], 'production') ?? '', /name: ci/);
});

test('it runs verify with a frozen lockfile, and writes no Node or pnpm version by hand', () => {
  const content = workflowFor(['core-quality']) ?? '';

  assert.match(content, /pnpm install --frozen-lockfile/);
  assert.match(content, /pnpm run verify/);
  assert.match(content, /node-version-file: \.nvmrc/);
  assert.doesNotMatch(content, /node-version: /);
  assert.match(
    content,
    /group: ci-\$\{\{ github\.workflow \}\}-\$\{\{ github\.ref \}\}/,
    'GitHub expressions survive the renderer',
  );
});

test('every action is pinned by the hash versions.json holds, with its version in a comment', () => {
  const tools = loadVersions(EXAMPLE_ROOT).tools;
  const content = workflowFor(['core-quality']) ?? '';

  for (const action of ['actions/checkout', 'pnpm/action-setup', 'actions/setup-node']) {
    const entry = tools?.[action];
    assert.match(entry?.pin ?? '', /^[0-9a-f]{40}$/, `${action} has a commit pin`);
    assert.ok(content.includes(`${action}@${entry?.pin} # v${entry?.resolved}`), `${action} is pinned by hash`);
  }
  for (const [, ref] of content.matchAll(/uses: \S+@(\S+)/g))
    assert.match(ref ?? '', /^[0-9a-f]{40}$/, 'no action is referenced by a tag');
});
