import { strict as assert } from 'node:assert';
import { stdout } from 'node:process';
import { test } from 'node:test';
import { recipeHint, startSession, summarize, wrap } from '../src/menu.ts';
import { loadVersions } from '../src/versions.ts';
import { EXAMPLE_ROOT } from './fixtures.ts';

test('the summary shows the real shared versions, not a hand-written list', () => {
  const session = startSession(EXAMPLE_ROOT, 'default');
  const lines = summarize(EXAMPLE_ROOT, { name: 'demo', ...session }).join('\n');
  const manifest = loadVersions(EXAMPLE_ROOT);

  assert.match(lines, new RegExp(`Node ${manifest.runtime.node?.resolved}`));
  assert.doesNotMatch(lines, /vitest/i);
  assert.doesNotMatch(lines, /\bzod\b/i);
});

test('wrap breaks at the real terminal width, not a fixed guess', () => {
  const original = stdout.columns;
  try {
    stdout.columns = 20;
    const lines = wrap(['one', 'two', 'three', 'four', 'five'], '  ');

    assert.ok(lines.length > 1, 'a narrow terminal forces more than one line');
    for (const line of lines) assert.ok(line.length <= 20, `"${line}" (${line.length}) is wider than the terminal`);
  } finally {
    stdout.columns = original;
  }
});

test('wrap accounts for the indent it prepends, not only the content', () => {
  // 'a'.repeat(15) + ' · ' + 'bb' is exactly 20 chars: at width 20 the old code (which measured
  // content only) kept them on one line, printing indent + content = 24 chars, past the terminal.
  const indent = '    ';
  const lines = wrap(['a'.repeat(15), 'bb'], indent, 20);

  assert.equal(lines.length, 2, 'the indent leaves no room for both items on one line');
  for (const line of lines) assert.ok(line.length <= 20, `"${line}" (${line.length}) is wider than the terminal`);
});

test('a recipe hint is its first sentence and never wider than the line it shares with the label', () => {
  const long = 'A web app and its API in one monorepo, with the shared contracts. The option I use when I can.';

  assert.equal(recipeHint('One sentence. Another one.', 10, 80), 'One sentence.');
  assert.equal(recipeHint('No full stop here', 10, 80), 'No full stop here');

  const cut = recipeHint(long, 20, 60);
  assert.ok(cut.length <= 60 - 7 - 20, cut);
  assert.ok(cut.endsWith('…'), cut);
});
