import { strict as assert } from 'node:assert';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { duplicateContent } from '../src/duplicates.ts';

const LONG = Array.from({ length: 10 }, (_, index) => `line ${index}`).join('\n');

function modulesWith(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'canon-duplicates-'));
  for (const [path, text] of Object.entries(files)) {
    const full = join(root, path);
    mkdirSync(join(full, '..'), { recursive: true });
    writeFileSync(full, text);
  }
  return root;
}

test('the same long text in two modules is reported once, with every path', () => {
  const root = modulesWith({
    'a/files/x.tpl': LONG,
    'b/files/y.tpl': LONG,
    'c/blocks/z.txt': LONG,
    'a/files/other.tpl': `${LONG}\nand more`,
  });

  assert.deepEqual(duplicateContent(root, 8), [['a/files/x.tpl', 'b/files/y.tpl', 'c/blocks/z.txt']]);
});

test('short fragments, and a text repeated inside one module, are not reported', () => {
  const root = modulesWith({
    'a/blocks/short.txt': 'one\ntwo',
    'b/blocks/short.txt': 'one\ntwo',
    'a/files/x.tpl': LONG,
    'a/files/y.tpl': LONG,
  });

  assert.deepEqual(duplicateContent(root, 8), []);
});
