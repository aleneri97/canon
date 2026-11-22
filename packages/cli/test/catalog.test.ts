import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import type { CategoryWithOptions } from '../src/catalog.ts';
import { availableOptions, isRecommended, resolveVariant, satisfies } from '../src/catalog.ts';
import type { CanonModule } from '../src/modules.ts';

const module_ = (overrides: Partial<CanonModule> = {}): CanonModule =>
  ({
    id: 'fixture',
    kind: 'addon',
    status: 'approved',
    history: [],
    reason: 'test module',
    provides: [],
    requires: [],
    conflicts: [],
    files: [{ path: 'fixture.md', template: 'fixture.tpl', mode: 'seeded' }],
    dir: '/fixture',
    ...overrides,
  }) as CanonModule;

const category = (overrides: Partial<CategoryWithOptions> = {}): CategoryWithOptions =>
  ({
    id: 'fixture-category',
    title: 'Test category',
    area: 'web',
    preselected: true,
    options: [],
    ...overrides,
  }) as CategoryWithOptions;

test('satisfies: requires needs all, requiresAny needs one', () => {
  const capabilities = new Set(['a', 'b']);

  assert.equal(satisfies({ requires: ['a', 'b'] }, capabilities), true);
  assert.equal(satisfies({ requires: ['a', 'c'] }, capabilities), false);
  assert.equal(satisfies({ requiresAny: ['c', 'b'] }, capabilities), true);
  assert.equal(satisfies({ requiresAny: ['c', 'd'] }, capabilities), false);
  assert.equal(satisfies({}, capabilities), true, 'with no requires or requiresAny it is vacuously met');
});

test('satisfies: unless is met only when none of its capabilities are present', () => {
  const capabilities = new Set(['a', 'b']);

  assert.equal(satisfies({ unless: ['c', 'd'] }, capabilities), true);
  assert.equal(satisfies({ unless: ['c', 'a'] }, capabilities), false);
  assert.equal(satisfies({ requires: ['a'], unless: ['b'] }, capabilities), false, 'requires and unless both apply');
  assert.equal(satisfies({ requires: ['a'], unless: ['z'] }, capabilities), true);
});

test('availableOptions: with Angular a category that requires React does not appear', () => {
  const routing = category({
    id: 'routing',
    requires: ['framework:react'],
    options: [module_({ id: 'react-router' })],
  });

  assert.deepEqual(availableOptions(routing, new Set(['framework:angular'])), []);
  assert.deepEqual(
    availableOptions(routing, new Set(['framework:react'])).map((option) => option.id),
    ['react-router'],
  );
});

test('availableOptions: with MySQL the category appears but the Supabase option (Postgres only) does not', () => {
  const dbHost = category({
    id: 'db-host',
    requiresAny: ['db:postgres', 'db:mysql'],
    options: [module_({ id: 'dbhost-supabase', requires: ['db:postgres'] }), module_({ id: 'dbhost-local' })],
  });

  const withMysql = availableOptions(dbHost, new Set(['db:mysql']));

  assert.deepEqual(
    withMysql.map((option) => option.id),
    ['dbhost-local'],
    'the category is not emptied, but the option requiring Postgres is filtered out',
  );
});

test('resolveVariant: Lucide resolves to the package of the present framework', () => {
  const lucide = module_({
    id: 'icons-lucide',
    variants: { 'framework:angular': 'lucide-angular', 'framework:react': 'lucide-react' },
  });

  assert.equal(resolveVariant(lucide, new Set(['framework:angular'])), 'lucide-angular');
  assert.equal(resolveVariant(lucide, new Set(['framework:react'])), 'lucide-react');
  assert.equal(resolveVariant(lucide, new Set(['framework:svelte'])), undefined);
  assert.equal(resolveVariant(module_(), new Set(['framework:react'])), undefined, 'without variants, undefined');
});

test('isRecommended: true always, a list only with some capability, undefined never', () => {
  const capabilities = new Set(['db:mysql']);

  assert.equal(isRecommended(module_({ recommended: true }), capabilities), true);
  assert.equal(isRecommended(module_({ recommended: ['db:mysql'] }), capabilities), true);
  assert.equal(isRecommended(module_({ recommended: ['db:postgres'] }), capabilities), false);
  assert.equal(isRecommended(module_(), capabilities), false);
});
