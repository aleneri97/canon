import { strict as assert } from 'node:assert';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { why } from '../src/commands.ts';
import { FILE, OWNER_SEPARATOR } from '../src/constants.ts';
import { fixtureRoot } from './fixtures.ts';

// A module that went back and forth: rejected, tried again, rejected once more.
const HISTORY = [
  { to: 'rejected', at: '2026-01-01', by: 'Ada Lovelace', reason: 'first pass' },
  { to: 'trial', at: '2026-02-01', by: 'Ada Lovelace' },
  { to: 'rejected', at: '2026-09-22', by: 'Ada Lovelace', reason: 'second pass' },
];

function project(moduleId: string): string {
  const work = mkdtempSync(join(tmpdir(), 'canon-why-'));
  mkdirSync(join(work, 'src'), { recursive: true });
  writeFileSync(join(work, 'src/index.ts'), '');
  writeFileSync(
    join(work, FILE.state),
    JSON.stringify({
      canonVersion: '0.1.0',
      createdAt: '2026-09-22',
      updatedAt: '2026-09-22',
      recipe: 'test',
      topology: 'single-app',
      answers: {},
      modules: [moduleId],
      files: { 'src/index.ts': { module: moduleId, mode: 'seeded', hash: 'x' } },
      ejected: [],
    }),
  );
  return work;
}

function say(body: () => void): string[] {
  const original = process.stdout.write.bind(process.stdout);
  const lines: string[] = [];
  process.stdout.write = ((chunk: string): boolean => {
    lines.push(...String(chunk).split('\n'));
    return true;
  }) as typeof process.stdout.write;
  try {
    body();
  } finally {
    process.stdout.write = original;
  }
  return lines;
}

function inWorkDir<T>(work: string, body: () => T): T {
  const previous = process.cwd();
  process.chdir(work);
  try {
    return body();
  } finally {
    process.chdir(previous);
  }
}

test('why shows the last transition plus a count when the module went back and forth', () => {
  const root = fixtureRoot({ 'charts-recharts': { category: 'charts', status: 'rejected', history: HISTORY } }, [
    { id: 'charts', title: 'Charts', area: 'web', order: 10, preselected: false },
  ]);
  const work = project('charts-recharts');

  const lines = inWorkDir(work, () => say(() => why(root, 'src/index.ts')));
  const text = lines.join('\n');

  assert.match(text, /Status\s+rejected \(2 times, last on 2026-09-22\): second pass/);
  assert.match(text, /canon why src\/index\.ts --history for the full history/);
  assert.doesNotMatch(text, /first pass/, 'without --history only the last transition shows');
});

test('why --history lists every transition, oldest first', () => {
  const root = fixtureRoot({ 'charts-recharts': { category: 'charts', status: 'rejected', history: HISTORY } }, [
    { id: 'charts', title: 'Charts', area: 'web', order: 10, preselected: false },
  ]);
  const work = project('charts-recharts');

  const lines = inWorkDir(work, () => say(() => why(root, 'src/index.ts', { history: true })));
  const text = lines.join('\n');

  assert.match(text, /History/);
  assert.match(text, /rejected {2}2026-01-01 {2}Ada Lovelace — first pass/);
  assert.match(text, /trial {2}2026-02-01 {2}Ada Lovelace/);
  assert.match(text, /rejected {2}2026-09-22 {2}Ada Lovelace — second pass/);
});

test('a module with a single transition shows it with no count and no hint', () => {
  const root = fixtureRoot(
    {
      'charts-chartjs': {
        category: 'charts',
        history: [{ to: 'approved', at: '2026-09-22', by: 'Ada Lovelace' }],
      },
    },
    [{ id: 'charts', title: 'Charts', area: 'web', order: 10, preselected: false }],
  );
  const work = project('charts-chartjs');

  const lines = inWorkDir(work, () => say(() => why(root, 'src/index.ts')));
  const text = lines.join('\n');

  assert.match(text, /Status\s+approved \(2026-09-22\)/);
  assert.doesNotMatch(text, /times/);
  assert.doesNotMatch(text, /--history/);
});

test('a file several modules contribute to names each of them, not one that does not exist', () => {
  const root = fixtureRoot(
    {
      'core-quality': { reason: 'the shared rules', history: [{ to: 'approved', at: '2026-09-22', by: 'ada' }] },
      'styling-tailwind': { reason: 'styles for a UI', status: 'trial', history: HISTORY.slice(0, 2) },
    },
    [],
  );
  const work = project(['core-quality', 'styling-tailwind'].join(OWNER_SEPARATOR));

  const text = inWorkDir(work, () => say(() => why(root, 'src/index.ts'))).join('\n');

  assert.match(text, /Reason\s+core-quality: the shared rules/);
  assert.match(text, /styling-tailwind: styles for a UI/);
  assert.match(text, /core-quality: approved \(2026-09-22\)/);
  assert.match(text, /edit\s+modules\/core-quality\//);
  assert.match(text, /edit\s+modules\/styling-tailwind\//);
  assert.doesNotMatch(text, /no longer in the catalog/);
  assert.doesNotMatch(text, new RegExp(`modules/core-quality${OWNER_SEPARATOR.replace('+', '\\+')}`));
});
