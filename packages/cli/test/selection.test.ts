import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { selectionFromRecipe } from '../src/commands.ts';
import { seedFor, selectionForSession, startSession } from '../src/menu.ts';
import type { Recipe } from '../src/modules.ts';
import { loadRecipes } from '../src/modules.ts';
import { EXAMPLE_ROOT } from './fixtures.ts';

test('--recipe default and the menu on "Default" choose the same modules', () => {
  const fromRecipe = selectionFromRecipe(EXAMPLE_ROOT, 'demo', 'default');
  const fromMenu = selectionForSession(
    EXAMPLE_ROOT,
    'demo',
    startSession(EXAMPLE_ROOT, 'default', seedFor(EXAMPLE_ROOT, 'default')),
  );

  assert.equal(fromRecipe.topology, 'monorepo');
  assert.equal(fromMenu.topology, 'monorepo');
  assert.deepEqual([...fromRecipe.modules].sort(), [...fromMenu.modules].sort());
  assert.deepEqual(fromRecipe.answers, fromMenu.answers);
});

test('the Default carries no component library: a recipe that names none in a category leaves it empty', () => {
  const fromRecipe = selectionFromRecipe(EXAMPLE_ROOT, 'demo', 'default');
  const fromMenu = selectionForSession(
    EXAMPLE_ROOT,
    'demo',
    startSession(EXAMPLE_ROOT, 'default', seedFor(EXAMPLE_ROOT, 'default')),
  );

  for (const selection of [fromRecipe, fromMenu]) {
    assert.deepEqual(
      selection.modules.filter((id) => id.startsWith('components-')),
      [],
    );
  }
});

test('the menu on a recipe opens the board seeded with its modules, rigor and origin', () => {
  const recipe: Recipe = { ...(loadRecipes(EXAMPLE_ROOT).get('webapp') as Recipe), rigor: 'production' };
  const session = startSession(EXAMPLE_ROOT, 'recipe', recipe.modules, recipe);
  const selection = selectionForSession(EXAMPLE_ROOT, 'demo', session);

  assert.equal(session.kind, 'recipe');
  assert.equal(session.kindLabel, recipe.name);
  assert.equal(session.project.rigor, 'production');
  assert.equal(selection.recipe, 'webapp');
  assert.equal(selection.answers.rigor, 'production');
  assert.deepEqual(
    [...selection.modules].sort(),
    [...selectionFromRecipe(EXAMPLE_ROOT, 'demo', 'webapp').modules].sort(),
  );
});

test('every recipe opens a board that creates the modules the recipe itself creates', () => {
  for (const recipe of loadRecipes(EXAMPLE_ROOT).values()) {
    const fromMenu = selectionForSession(
      EXAMPLE_ROOT,
      'demo',
      startSession(EXAMPLE_ROOT, 'recipe', recipe.modules, recipe),
    );
    const fromRecipe = selectionFromRecipe(EXAMPLE_ROOT, 'demo', recipe.id);

    assert.equal(fromMenu.topology, recipe.topology, recipe.id);
    assert.deepEqual([...fromMenu.modules].sort(), [...fromRecipe.modules].sort(), recipe.id);
  }
});
