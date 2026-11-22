import { strict as assert } from 'node:assert';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { assertProjectName, selectionFromModules, selectionFromRecipe } from '../src/commands.ts';
import { CUSTOM_RECIPE, ERROR_CODE, TOPOLOGY } from '../src/constants.ts';
import { CanonError } from '../src/core.ts';
import { loadRecipes } from '../src/modules.ts';
import { EXAMPLE_ROOT, fixtureRoot } from './fixtures.ts';

const codeOf = (run: () => unknown): string | undefined => {
  try {
    run();
  } catch (error) {
    return error instanceof CanonError ? error.code : undefined;
  }
  return undefined;
};

test('--modules builds a custom selection that always carries core-quality, once', () => {
  const selection = selectionFromModules(EXAMPLE_ROOT, 'demo', [
    'framework-angular',
    ' core-quality ',
    'framework-angular',
  ]);

  assert.equal(selection.recipe, CUSTOM_RECIPE);
  assert.equal(selection.topology, TOPOLOGY.singleApp);
  assert.deepEqual(selection.modules, ['core-quality', 'framework-angular']);
  assert.equal(selection.answers.rigor, 'experiment');
});

test('--rigor reaches the answers and an unknown level is rejected', () => {
  assert.equal(
    selectionFromModules(EXAMPLE_ROOT, 'demo', ['agent-workflow'], 'production').answers.rigor,
    'production',
  );
  assert.equal(
    codeOf(() => selectionFromModules(EXAMPLE_ROOT, 'demo', ['agent-workflow'], 'strict')),
    ERROR_CODE.ARG_INVALID,
  );
});

test('an empty list is ARG_MISSING', () => {
  assert.equal(
    codeOf(() => selectionFromModules(EXAMPLE_ROOT, 'demo', ['', ' '])),
    ERROR_CODE.ARG_MISSING,
  );
});

test('a project name is a plain folder name: no path, no space, no shell character, not too long', () => {
  for (const good of ['demo', 'my-app', 'app.v2', 'a_b', '9lives', 'x'.repeat(100)]) {
    assert.equal(
      codeOf(() => assertProjectName(good)),
      undefined,
      good,
    );
  }
  for (const bad of [
    '../x',
    '../../x',
    'a/b',
    '/abs',
    '.hidden',
    '-flag',
    'My App',
    'Upper',
    'a;b',
    'a$(b)',
    'a b',
    '',
    'x'.repeat(101),
  ]) {
    assert.equal(
      codeOf(() => assertProjectName(bad)),
      ERROR_CODE.ARG_INVALID,
      JSON.stringify(bad),
    );
  }
});

test('a recipe is checked for shape when it is read, naming the file and the problem', () => {
  const recipe = {
    id: 'r',
    name: 'R',
    description: 'd',
    status: 'trial',
    topology: 'single-app',
    modules: ['core-quality'],
    asks: ['projectName'],
  };
  const rootWith = (body: unknown): string => {
    const root = fixtureRoot({}, []);
    mkdirSync(join(root, 'recipes'), { recursive: true });
    writeFileSync(join(root, 'recipes', 'r.json'), JSON.stringify(body));
    return root;
  };

  assert.equal(loadRecipes(rootWith(recipe)).get('r')?.name, 'R');
  for (const broken of [
    { ...recipe, modules: [] },
    { ...recipe, modules: 'core-quality' },
    { ...recipe, topology: 'cluster' },
    { ...recipe, status: 'ready' },
    { ...recipe, rigor: 'loose' },
    { ...recipe, id: '' },
    [],
  ]) {
    assert.equal(
      codeOf(() => loadRecipes(rootWith(broken))),
      ERROR_CODE.RECIPE_INVALID,
      JSON.stringify(broken),
    );
  }
});

test('a retired recipe says why, a rejected one has to, and create refuses it', () => {
  const recipe = {
    id: 'r',
    name: 'R',
    description: 'd',
    status: 'rejected',
    topology: 'single-app',
    modules: ['core-quality'],
    asks: ['projectName'],
    retired: { at: '2026-11-20', reason: 'folded into webapp' },
  };
  const rootWith = (body: unknown): string => {
    const root = fixtureRoot({}, []);
    mkdirSync(join(root, 'recipes'), { recursive: true });
    writeFileSync(join(root, 'recipes', 'r.json'), JSON.stringify(body));
    return root;
  };

  assert.equal(loadRecipes(rootWith(recipe)).get('r')?.retired?.reason, 'folded into webapp');
  const { retired: _retired, ...withoutWhy } = recipe;
  for (const broken of [withoutWhy, { ...recipe, retired: { at: '2026-11-20' } }, { ...recipe, retired: 'gone' }]) {
    assert.equal(
      codeOf(() => loadRecipes(rootWith(broken))),
      ERROR_CODE.RECIPE_INVALID,
      JSON.stringify(broken),
    );
  }

  assert.equal(
    codeOf(() => selectionFromRecipe(rootWith(recipe), 'demo', 'r')),
    ERROR_CODE.RECIPE_RETIRED,
  );
});
