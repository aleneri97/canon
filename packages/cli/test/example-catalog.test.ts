import { strict as assert } from 'node:assert';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { FILE } from '../src/constants.ts';
import { formatJson } from '../src/core.ts';
import { duplicateContent } from '../src/duplicates.ts';
import { loadMatrixSpec } from '../src/matrix.ts';
import { loadModules, loadRecipes } from '../src/modules.ts';
import { capabilityProblems, slotProblems } from './catalog-checks.ts';
import { EXAMPLE_ROOT } from './fixtures.ts';

// The example is what a stranger reads first, so it has to stand alone: nothing in it may point at a module,
// a capability or a file that the example does not have. These checks run on any catalog; here they run on this one.
const modules = [...loadModules(EXAMPLE_ROOT).values()];

test('the example asks for no capability that nothing in it provides', () => {
  assert.deepEqual(capabilityProblems(EXAMPLE_ROOT), []);
});

test('every slot a block of the example fills exists in the skeleton of its file', () => {
  assert.deepEqual(slotProblems(EXAMPLE_ROOT), []);
});

test('every template and block of a module is named by its module.json', () => {
  const unreferenced = modules.flatMap((module) => {
    const named = new Set([
      ...module.files.flatMap((file) => (file.template === undefined ? [] : [`files/${file.template}`])),
      ...module.files.flatMap((file) => (file.blocks ?? []).map((block) => `blocks/${block.name}`)),
    ]);
    return ['files', 'blocks'].flatMap((folder) => {
      const base = join(module.dir, folder);
      if (!existsSync(base)) return [];
      return (
        readdirSync(base, { recursive: true, withFileTypes: true }) as {
          name: string;
          parentPath: string;
          isFile(): boolean;
        }[]
      )
        .filter((entry) => entry.isFile())
        .map((entry) => `${folder}/${join(entry.parentPath, entry.name).slice(base.length + 1)}`)
        .filter((path) => !named.has(path))
        .map((path) => `${module.id}/${path}`);
    });
  });

  assert.deepEqual(unreferenced, []);
});

test('no long text is copied between two modules of the example', () => {
  assert.deepEqual(duplicateContent(join(EXAMPLE_ROOT, 'modules'), 8), []);
});

test('every module of the example has a guide that says how to change it', () => {
  assert.deepEqual(
    modules.filter((module) => !existsSync(join(module.dir, FILE.guide))).map((module) => module.id),
    [],
  );
});

test('recipes and matrix cases name only modules the example has', () => {
  const known = new Set(modules.map((module) => module.id));
  const named = [
    ...[...loadRecipes(EXAMPLE_ROOT).values()].flatMap((recipe) => recipe.modules.map((id) => [recipe.id, id])),
    ...loadMatrixSpec(EXAMPLE_ROOT).extra.flatMap((entry) => (entry.modules ?? []).map((id) => [entry.id, id])),
    ...loadMatrixSpec(EXAMPLE_ROOT).pairs.flatMap((pair) => pair.modules.map((id) => [pair.modules.join('+'), id])),
  ];

  assert.deepEqual(
    named.filter(([, id]) => !known.has(id as string)).map(([who, id]) => `${who} names ${id}`),
    [],
  );
});

test('the JSON of the example is written the way canon catalog writes it, so editing it makes no noise in git', () => {
  const files = [
    FILE.categories,
    FILE.versions,
    FILE.matrix,
    ...readdirSync(join(EXAMPLE_ROOT, 'recipes')).map((name) => `recipes/${name}`),
    ...modules.map((module) => `modules/${module.id}/${FILE.module}`),
  ];

  for (const path of files) {
    const text = readFileSync(join(EXAMPLE_ROOT, path), 'utf8');
    assert.equal(formatJson(JSON.parse(text)), text, `${path} is not in canon's own JSON format`);
  }
});
