import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { applyChanges } from '../src/catalog-changes.ts';
import {
  conditionCapabilities,
  isCapability,
  markChanges,
  openChanges,
  openTargets,
  ownCapability,
  unconditionedTargets,
  widenConditions,
} from '../src/catalog-open.ts';
import { loadModules } from '../src/modules.ts';
import { fixtureRoot } from './fixtures.ts';

test('widenConditions turns requires into an OR list, adds to one, and refuses (A or B) and (C or D)', () => {
  assert.deepEqual(widenConditions({ requires: ['framework:angular'] }, 'framework:angular', 'spa'), {
    set: { requiresAny: ['framework:angular', 'spa'] },
    unset: ['requires'],
  });
  assert.deepEqual(widenConditions({ requires: ['ui', 'framework:angular'] }, 'framework:angular', 'spa'), {
    set: { requires: ['ui'], requiresAny: ['framework:angular', 'spa'] },
    unset: [],
  });
  assert.deepEqual(widenConditions({ requiresAny: ['framework:angular', 'spa'] }, 'spa', 'framework:astro'), {
    set: { requiresAny: ['framework:angular', 'spa', 'framework:astro'] },
    unset: [],
  });
  assert.equal(widenConditions({ requiresAny: ['framework:angular', 'spa'] }, 'spa', 'framework:angular'), 'untouched');
  assert.equal(widenConditions({ requires: ['ui'] }, 'framework:angular', 'spa'), 'untouched');
  assert.equal(
    widenConditions(
      { requires: ['framework:angular'], requiresAny: ['db:postgres', 'db:mysql'] },
      'framework:angular',
      'spa',
    ),
    'blocked',
  );
});

const wrapper = (): Record<string, unknown> => ({
  category: 'carousel',
  requires: ['framework:angular'],
  files: [
    {
      path: 'package.json',
      mode: 'merged',
      assemble: 'json',
      blocks: ['package.json', { name: 'package-angular.json', requires: ['framework:angular'] }],
    },
    { path: 'src/setup.ts', template: 'setup.tpl', mode: 'seeded', requires: ['framework:angular'] },
    { path: 'docs/next-steps.md', mode: 'seeded', assemble: 'markdown', blocks: ['next.md'] },
  ],
  commands: [{ run: ['pnpm', 'exec', 'tool', 'init'], requires: ['framework:angular'] }],
});

test('openTargets lists blocks before entries, and commands, that name the capability', () => {
  const root = fixtureRoot({ 'carousel-embla': wrapper() }, []);
  const module = loadModules(root).get('carousel-embla');
  assert.ok(module);

  assert.deepEqual(
    openTargets(module, 'framework:angular').map((item) => item.label),
    ['package.json › package-angular.json', 'src/setup.ts', 'pnpm exec tool init'],
  );
  assert.deepEqual(conditionCapabilities(module), ['framework:angular']);
});

test('openChanges widens the module and the shared entries, and the result loads', () => {
  const root = fixtureRoot({ 'carousel-embla': wrapper() }, []);
  const module = loadModules(root).get('carousel-embla');
  assert.ok(module);
  const items = openTargets(module, 'framework:angular');
  const shared = items.filter((item) => item.label !== 'src/setup.ts');

  applyChanges(root, openChanges(module, 'framework:angular', 'framework:react', shared));

  const written = JSON.parse(readFileSync(join(root, 'modules/carousel-embla/module.json'), 'utf8'));
  assert.deepEqual(written.requires, []);
  assert.deepEqual(written.requiresAny, ['framework:angular', 'framework:react']);
  assert.ok(
    Object.keys(written).indexOf('requiresAny') === Object.keys(written).indexOf('requires') + 1,
    'requiresAny is written next to requires',
  );
  assert.deepEqual(written.files[0].blocks[1], {
    name: 'package-angular.json',
    requiresAny: ['framework:angular', 'framework:react'],
  });
  assert.deepEqual(written.files[1].requires, ['framework:angular'], 'the unshared entry keeps its condition');
  assert.deepEqual(written.commands[0], {
    run: ['pnpm', 'exec', 'tool', 'init'],
    requiresAny: ['framework:angular', 'framework:react'],
  });
});

test('isCapability accepts the catalog shapes and ownCapability prefers the narrowed one', () => {
  for (const value of ['payments', 'orm:prisma', 'web:framework:angular', 'docs-site:starlight']) {
    assert.equal(isCapability(value), true, value);
  }
  for (const value of ['Payments', 'orm:', ':orm', 'db postgres', '']) assert.equal(isCapability(value), false, value);

  const root = fixtureRoot({ 'orm-drizzle': { provides: ['orm', 'orm:drizzle', 'db:relational'] } }, []);
  const module = loadModules(root).get('orm-drizzle');
  assert.ok(module);
  assert.equal(ownCapability(module), 'orm:drizzle');
});

// A module written for one framework: nothing in it names that framework, so nothing can be told apart until it is marked.
const unconditioned = (): Record<string, unknown> => ({
  requires: [],
  files: [
    { path: 'src/mail/mail.service.ts', template: 'service.tpl', mode: 'seeded' },
    { path: 'src/mail/mail.module.ts', template: 'module.tpl', mode: 'seeded' },
    { path: '.env.example', mode: 'seeded', assemble: 'lines', blocks: ['env.txt'] },
    { path: 'package.json', mode: 'merged', assemble: 'json', blocks: ['a.json'] },
    { path: 'package.json', mode: 'merged', assemble: 'json', blocks: ['b.json'] },
    { path: 'src/app.module.ts', mode: 'seeded', assemble: 'slots', blocks: ['x.txt'], requires: ['framework:nestjs'] },
  ],
  commands: [{ run: ['pnpm', 'exec', 'tool', 'init'] }],
});

test('unconditionedTargets lists the entries with no condition, and reports a path it cannot tell apart', () => {
  const root = fixtureRoot({ mailer: unconditioned() }, []);
  const module = loadModules(root).get('mailer');
  assert.ok(module);

  const { items, ambiguous } = unconditionedTargets(module);

  assert.deepEqual(
    items.map((item) => item.label),
    ['src/mail/mail.service.ts', 'src/mail/mail.module.ts', '.env.example', 'pnpm exec tool init'],
  );
  assert.deepEqual(ambiguous, ['package.json'], 'two entries with the same path and no condition');
});

test('marking entries gives them the capability as a requires, and the module still loads and can then be opened', () => {
  const root = fixtureRoot({ mailer: unconditioned() }, []);
  const module = loadModules(root).get('mailer');
  assert.ok(module);
  const marked = unconditionedTargets(module).items.filter((item) => item.label.startsWith('src/mail/'));

  applyChanges(root, openChanges(module, 'framework:nestjs', 'framework:express', [], marked));

  const written = JSON.parse(readFileSync(join(root, 'modules/mailer/module.json'), 'utf8'));
  assert.deepEqual(written.files[0].requires, ['framework:nestjs']);
  assert.deepEqual(written.files[1].requires, ['framework:nestjs']);
  assert.equal(written.files[2].requires, undefined, 'what was not marked still applies everywhere');
  assert.equal(written.commands[0].requires, undefined);
  assert.equal(loadModules(root).get('mailer')?.files[0]?.requires?.[0], 'framework:nestjs');
});

test('markChanges names each entry the way the patch will look for it', () => {
  const root = fixtureRoot({ mailer: unconditioned() }, []);
  const module = loadModules(root).get('mailer');
  assert.ok(module);
  const [first] = unconditionedTargets(module).items;
  assert.ok(first);

  assert.deepEqual(markChanges(module, 'framework:nestjs', [first]), [
    {
      kind: 'patch-entry',
      moduleId: 'mailer',
      list: 'files',
      match: { path: 'src/mail/mail.service.ts', conditions: {} },
      set: { requires: ['framework:nestjs'] },
    },
  ]);
});
