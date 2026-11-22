import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { capabilitiesFor, withAutoModules } from '../src/catalog.ts';
import { baseAnswers, buildPlan } from '../src/commands.ts';
import { loadModules, resolveSelection } from '../src/modules.ts';
import { loadVersions } from '../src/versions.ts';
import { EXAMPLE_ROOT } from './fixtures.ts';

const catalog = loadModules(EXAMPLE_ROOT);
type Plan = ReturnType<typeof buildPlan>;

function build(ids: string[]): { ids: string[]; plan: Plan } {
  const all = withAutoModules(ids, catalog, undefined);
  const modules = resolveSelection(all, catalog);
  return {
    ids: all,
    plan: buildPlan(modules, baseAnswers(EXAMPLE_ROOT, 'demo'), capabilitiesFor(modules, undefined), () => undefined),
  };
}

const at = (plan: Plan, path: string) => plan.find((entry) => entry.path === path);

test('without a framework Zod arrives with an env.ts, its test, and an entry that uses it', () => {
  const { ids, plan } = build(['core-quality']);
  const { packages } = loadVersions(EXAMPLE_ROOT);
  const pkg = JSON.parse(at(plan, 'package.json')?.content ?? '{}');

  assert.ok(ids.includes('validation-zod'));
  assert.equal(pkg.dependencies.zod, packages.zod?.resolved);
  assert.equal(pkg.devDependencies['@types/node'], packages['@types/node']?.resolved);
  assert.match(at(plan, 'src/env.ts')?.content ?? '', /safeParse/);
  assert.match(at(plan, 'src/env.test.ts')?.content ?? '', /from 'vitest'/);

  const index = at(plan, 'src/index.ts')?.content ?? '';
  assert.match(index, /export \{\};/, 'core keeps its placeholder');
  assert.match(index, /export \{ env \} from '\.\/env\.ts';/);
  assert.equal(at(plan, 'src/index.ts')?.module, 'core-quality + validation-zod');
});

test('the Node tsconfig lets .ts imports and node types load, which env.ts needs', () => {
  const tsconfig = JSON.parse(at(build(['core-quality']).plan, 'tsconfig.json')?.content ?? '{}');

  assert.equal(tsconfig.compilerOptions.allowImportingTsExtensions, true);
  assert.deepEqual(tsconfig.compilerOptions.types, ['node']);
});
