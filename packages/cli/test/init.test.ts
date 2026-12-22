import { strict as assert } from 'node:assert';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { catalogRootOrFail } from '../src/catalog-root.ts';
import { CANON_ROOT, CATALOG_ENV, COMMAND, ERROR_CODE, FILE, FLAG, VERIFY_SKIP } from '../src/constants.ts';
import { CanonError } from '../src/core.ts';
import { copyCatalog } from '../src/engine.ts';

const temp = (): string => mkdtempSync(join(tmpdir(), 'canon-init-'));
const canon = (cwd: string, ...args: string[]) =>
  spawnSync(process.execPath, [join(CANON_ROOT, 'packages', 'cli', 'src', 'canon.ts'), ...args], {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, NO_COLOR: '1', [CATALOG_ENV]: '' },
  });

test('init copies a catalog that create reads, without what a run left behind', () => {
  const cwd = temp();
  const result = canon(cwd, COMMAND.init, 'mine');
  assert.equal(result.status, 0, result.stdout);
  for (const entry of ['modules', 'recipes', 'categories.json', FILE.versions]) {
    assert.ok(existsSync(join(cwd, 'mine', entry)), entry);
  }
  assert.ok(!existsSync(join(cwd, 'mine', FILE.matrixResults)));

  const create = canon(cwd, COMMAND.create, 'demo', FLAG.catalog, 'mine', FLAG.recipe, 'webapp', FLAG.dryRun);
  assert.equal(create.status, 0, create.stdout);
});

test('init writes nothing over a folder with content, and needs a folder', () => {
  const cwd = temp();
  writeFileSync(join(cwd, 'notes.txt'), 'mine');
  const taken = canon(cwd, COMMAND.init, '.');
  assert.equal(taken.status, 1);
  assert.match(taken.stdout, new RegExp(ERROR_CODE.DESTINATION_NOT_EMPTY));
  assert.ok(!existsSync(join(cwd, 'modules')));

  const file = canon(cwd, COMMAND.init, 'notes.txt');
  assert.match(file.stdout, new RegExp(ERROR_CODE.DESTINATION_NOT_EMPTY));

  const unnamed = canon(cwd, COMMAND.init);
  assert.match(unnamed.stdout, new RegExp(ERROR_CODE.ARG_MISSING));
});

test('a catalog installed under node_modules is copied whole', () => {
  const from = join(temp(), 'node_modules', 'pkg', 'catalog');
  mkdirSync(join(from, 'modules', 'one', 'node_modules'), { recursive: true });
  writeFileSync(join(from, 'modules', 'one', 'module.json'), '{}');
  const to = temp();
  copyCatalog(from, to, ['modules'], VERIFY_SKIP);
  assert.ok(existsSync(join(to, 'modules', 'one', 'module.json')));
  assert.ok(!existsSync(join(to, 'modules', 'one', 'node_modules')));
});

test('an installed engine with no catalog says to run init', () => {
  const engineRoot = temp();
  assert.throws(
    () => catalogRootOrFail({ engineRoot, cwd: engineRoot, installed: true }),
    (error: unknown) => error instanceof CanonError && error.message.includes(`canon ${COMMAND.init}`),
  );
});
