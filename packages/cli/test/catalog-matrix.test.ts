import { strict as assert } from 'node:assert';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { applyChanges, formatJson, materialize } from '../src/catalog-changes.ts';
import { matrixEntriesOf, recipeCase, recipeEntry, selectionProblem } from '../src/catalog-matrix.ts';
import { loadModules, loadRecipes } from '../src/modules.ts';
import { EXAMPLE_ROOT, fixtureRoot } from './fixtures.ts';

const matrixOf = (root: string): Record<string, unknown[]> =>
  JSON.parse(readFileSync(join(root, 'matrix.json'), 'utf8'));

test('add-matrix creates matrix.json when missing and appends a pair, a fixed case and a base', () => {
  const root = fixtureRoot({}, []);
  const pair = { modules: ['db-mysql', 'orm-prisma'], why: 'Prisma on MySQL', base: 'api' };
  const extra = { id: 'plain', why: 'no framework', modules: ['core-quality'] };

  applyChanges(root, [
    { kind: 'add-matrix', list: 'pairs', entry: pair },
    { kind: 'add-matrix', list: 'extra', entry: extra },
  ]);

  assert.deepEqual(matrixOf(root), { bases: [], extra: [extra], pairs: [pair] });
});

test('add-matrix refuses a pair in either order, a taken case id and a listed base', () => {
  const root = fixtureRoot({}, []);
  writeFileSync(
    join(root, 'matrix.json'),
    JSON.stringify({ bases: ['api'], extra: [{ id: 'plain', why: 'x' }], pairs: [{ modules: ['a', 'b'], why: 'x' }] }),
  );
  const duplicate = (error: unknown): boolean => (error as { code?: string }).code === 'MATRIX_DUPLICATE';

  assert.throws(
    () => materialize(root, [{ kind: 'add-matrix', list: 'pairs', entry: { modules: ['b', 'a'], why: 'y' } }]),
    duplicate,
  );
  assert.throws(
    () => materialize(root, [{ kind: 'add-matrix', list: 'extra', entry: { id: 'plain', why: 'y' } }]),
    duplicate,
  );
  assert.throws(() => materialize(root, [{ kind: 'add-matrix', list: 'bases', entry: 'api' }]), duplicate);
  assert.doesNotThrow(() =>
    materialize(root, [{ kind: 'add-matrix', list: 'pairs', entry: { modules: ['a', 'b'], why: 'y', base: 'api' } }]),
  );
});

test('a matrix.json that stops loading is rolled back like a module', () => {
  const root = fixtureRoot({}, []);
  assert.throws(
    () => applyChanges(root, [{ kind: 'add-matrix', list: 'pairs', entry: { modules: ['only-one'], why: 'x' } }]),
    /Nothing was written/,
  );
  assert.throws(() => readFileSync(join(root, 'matrix.json')), /ENOENT/);
});

test('selectionProblem accepts the real recipes and names what create would refuse', () => {
  const catalog = loadModules(EXAMPLE_ROOT);
  for (const recipe of loadRecipes(EXAMPLE_ROOT).values()) {
    assert.equal(selectionProblem(recipe.modules, catalog, recipe.topology), undefined, recipe.id);
  }
  assert.match(String(selectionProblem(['core-quality', 'no-such-module'], catalog, 'single-app')), /no-such-module/);
  assert.notEqual(
    selectionProblem(['core-quality', 'framework-angular', 'framework-react-vite'], catalog, 'single-app'),
    undefined,
  );
});

test('a recipe at production writes its rigor; experiment, which is what none means, writes nothing', () => {
  const base = { id: 'r', name: 'R', description: 'd', topology: 'single-app', modules: ['core-quality'], asks: [] };

  assert.equal(recipeEntry({ ...base, rigor: 'production' }).rigor, 'production');
  assert.equal('rigor' in recipeEntry({ ...base, rigor: 'experiment' }), false);
  assert.equal('rigor' in recipeEntry(base), false);
});

test('the case of a recipe is the recipe as it is, started from itself', () => {
  assert.deepEqual(recipeCase({ id: 'store', name: 'Store' }), {
    id: 'store',
    why: 'Store as the recipe states it',
    base: 'store',
  });
});

test('the entries of matrix.json that start from a recipe, whichever list they are in', () => {
  const spec = {
    bases: ['store', 'api'],
    extra: [
      { id: 'store', why: 'x', base: 'store' },
      { id: 'other', why: 'y', base: 'api' },
    ],
    pairs: [{ modules: ['a', 'b'], why: 'z', base: 'store' }],
  };

  assert.deepEqual(matrixEntriesOf(spec, 'store'), [
    { list: 'bases', entry: 'store' },
    { list: 'extra', entry: spec.extra[0] },
    { list: 'pairs', entry: spec.pairs[0] },
  ]);
  assert.deepEqual(matrixEntriesOf(spec, 'nothing'), []);
});

test('patch-recipe changes one field in place and unset takes one out, keeping the others where they are', () => {
  const root = fixtureRoot({}, []);
  const recipe = {
    id: 'r',
    name: 'R',
    description: 'd',
    status: 'trial',
    topology: 'single-app',
    modules: ['a'],
    asks: [],
  };
  mkdirSync(join(root, 'recipes'), { recursive: true });
  writeFileSync(join(root, 'recipes/r.json'), formatJson({ ...recipe, rigor: 'production' }));

  applyChanges(root, [{ kind: 'patch-recipe', id: 'r', set: { name: 'Shop' }, unset: ['rigor'] }]);

  const written = JSON.parse(readFileSync(join(root, 'recipes/r.json'), 'utf8'));
  assert.deepEqual(written, { ...recipe, name: 'Shop' });
  assert.deepEqual(Object.keys(written), Object.keys(recipe));
  assert.throws(() => applyChanges(root, [{ kind: 'patch-recipe', id: 'ghost', set: { name: 'x' } }]), /Cannot find/);
});

test('remove-matrix takes out a base, a case by id and a pair in either order, and says what it did not find', () => {
  const root = fixtureRoot({}, []);
  const pair = { modules: ['a', 'b'], why: 'z', base: 'store' };
  writeFileSync(
    join(root, 'matrix.json'),
    JSON.stringify({
      bases: ['store', 'api'],
      extra: [{ id: 'store', why: 'x', base: 'store' }],
      pairs: [pair],
    }),
  );

  applyChanges(root, [
    { kind: 'remove-matrix', list: 'bases', entry: 'store' },
    { kind: 'remove-matrix', list: 'extra', entry: { id: 'store', why: 'ignored', base: 'store' } },
    { kind: 'remove-matrix', list: 'pairs', entry: { modules: ['b', 'a'], why: 'ignored', base: 'store' } },
  ]);
  assert.deepEqual(matrixOf(root), { bases: ['api'], extra: [], pairs: [] });

  assert.throws(
    () => applyChanges(root, [{ kind: 'remove-matrix', list: 'bases', entry: 'store' }]),
    /does not list store under "bases"/,
  );
});

const handWritten = `{
  "bases": ["webapp", "api"],
  "extra": [
    {
      "id": "production",
      "why": "short enough to fit on one line",
      "rigor": "production"
    },
    { "id": "plain", "modules": ["core-quality"] }
  ]
}
`;

test('formatJson keeps open an object that was open in the file it replaces, as Biome does, and nothing else', () => {
  const value = JSON.parse(handWritten);

  assert.equal(formatJson(value, handWritten), handWritten);
  assert.match(
    formatJson(value),
    /\{ "id": "production", "why": "short enough to fit on one line", "rigor": "production" \}/,
  );
});

test('adding to matrix.json leaves the entries someone wrote open as they were', () => {
  const root = fixtureRoot({}, []);
  writeFileSync(join(root, 'matrix.json'), handWritten);

  const [file] = materialize(root, [
    { kind: 'add-matrix', list: 'extra', entry: { id: 'later', modules: ['agent-workflow'] } },
  ]);

  assert.match(file?.content ?? '', /\{\n {6}"id": "production",\n {6}"why": "short enough to fit on one line",/);
  assert.match(file?.content ?? '', /\{ "id": "later", "modules": \["agent-workflow"\] \}/);
});
