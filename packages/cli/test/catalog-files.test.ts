import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  commentFor,
  PART,
  partName,
  skeletonFor,
  templateValueFor,
  templateValueProblem,
  usedTemplateValues,
} from '../src/catalog-files.ts';
import { fillNames } from '../src/slots.ts';
import { EXAMPLE_ROOT } from './fixtures.ts';

test('every skeleton carries PENDING, and a JSON one is still valid JSON', () => {
  for (const part of Object.values(PART)) {
    const path = part === PART.json ? 'package.json' : 'src/app.ts';
    assert.ok(skeletonFor(part, path, ['imports']).includes('PENDING'), part);
  }
  assert.doesNotThrow(() => JSON.parse(skeletonFor(PART.json, 'package.json')));
  assert.doesNotThrow(() => JSON.parse(skeletonFor(PART.template, 'tsconfig.json')));
});

test('a slots skeleton opens one section per slot with the comment its file accepts', () => {
  const ts = skeletonFor(PART.slots, 'src/main.ts', ['imports', 'options']);
  assert.deepEqual(fillNames(ts), ['imports', 'options']);
  assert.ok(ts.startsWith('// canon:fill imports\n'));

  assert.deepEqual(fillNames(skeletonFor(PART.slots, 'supabase/config.toml', ['auth'])), ['auth']);
  assert.deepEqual(fillNames(skeletonFor(PART.slots, 'src/layouts/Layout.astro', ['head'])), ['head']);
  assert.deepEqual(commentFor('.env.example'), { open: '#', close: '' });
});

test('partName follows the catalog names and steps aside from a taken one', () => {
  assert.equal(partName(PART.template, 'src/pdf.ts', [], 'react-pdf'), 'pdf.ts.tpl');
  assert.equal(partName(PART.lines, '.gitignore', [], 'x'), 'gitignore.txt');
  assert.equal(partName(PART.json, 'package.json', [], 'x'), 'package.json');
  assert.equal(partName(PART.slots, 'src/main.tsx', ['main.txt'], 'sentry'), 'main-sentry.txt');
  assert.equal(
    partName(PART.markdown, 'docs/next-steps.md', ['next-steps.md', 'next-steps-neon.md'], 'neon'),
    'next-steps-neon-2.md',
  );
});

test('templateValueFor gives the names versions.json uses when nobody shortened them by hand', () => {
  assert.equal(templateValueFor('zustand'), 'zustandVersion');
  assert.equal(templateValueFor('@prisma/adapter-pg'), 'prismaAdapterPgVersion');
  assert.equal(templateValueFor('react-hook-form'), 'reactHookFormVersion');
  assert.equal(templateValueFor('@testing-library/react'), 'testingLibraryReactVersion');
});

test('templateValueProblem refuses a bad shape and a value another entry answers', () => {
  const used = usedTemplateValues({ packages: { zustand: { templateValue: 'zustandVersion' } }, tools: {} });
  assert.equal(templateValueProblem('jotaiVersion', used), undefined);
  assert.deepEqual(templateValueProblem('zustandVersion', used), { kind: 'taken', by: 'zustand' });
  assert.deepEqual(templateValueProblem('Jotai-version', used), { kind: 'shape' });
  assert.deepEqual(templateValueProblem('jotaiVersion', used, ['jotaiVersion']), { kind: 'taken', by: 'jotaiVersion' });
});

test('no two versions.json entries answer the same template value', () => {
  const manifest = JSON.parse(readFileSync(join(EXAMPLE_ROOT, 'versions.json'), 'utf8'));
  const values = [...Object.values(manifest.packages), ...Object.values(manifest.tools ?? {})]
    .map((entry) => (entry as { templateValue?: string }).templateValue)
    .filter((value) => value !== undefined);
  assert.equal(new Set(values).size, values.length);
  assert.equal(usedTemplateValues(manifest).size, values.length);
});
