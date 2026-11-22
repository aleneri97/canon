import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { orderFor, slotBefore } from '../src/catalog-category.ts';
import { applyChanges } from '../src/catalog-changes.ts';
import { fixtureRoot } from './fixtures.ts';

const api = [
  { id: 'framework-api', order: 10 },
  { id: 'database', order: 20 },
  { id: 'orm', order: 30 },
  { id: 'logger', order: 40 },
];

test('orderFor places a category inside its area: after the last, in a gap, at the start', () => {
  assert.equal(orderFor(api, { after: 'logger' }), 50);
  assert.equal(orderFor(api, { after: 'database' }), 25, 'db-host landed at 25 by hand for this reason');
  assert.equal(orderFor(api, { first: true }), 5);
});

test('orderFor refuses a place with no whole number left instead of renumbering', () => {
  const tight = [
    { id: 'a', order: 10 },
    { id: 'b', order: 11 },
  ];
  assert.equal(orderFor(tight, { after: 'a' }), undefined);
  assert.equal(orderFor([{ id: 'a', order: 1 }], { first: true }), undefined);
  assert.equal(orderFor(api, { after: 'missing' }), undefined);
});

test('orderFor ignores the category being moved, and slotBefore names its current neighbour', () => {
  assert.equal(orderFor(api, { after: 'logger' }, 'database'), 50);
  assert.equal(orderFor(api, { after: 'framework-api' }, 'database'), 20, 'its own place is a gap once it leaves');
  assert.equal(slotBefore(api, 'orm'), 'database');
  assert.equal(slotBefore(api, 'framework-api'), undefined);
});

test('patch-category removes a field and writes a new one next to where categories keep it', () => {
  const root = fixtureRoot({}, [
    { id: 'orm', title: 'ORM', area: 'api', order: 30, preselected: true, requires: ['db:postgres'] },
  ]);

  applyChanges(root, [
    { kind: 'patch-category', id: 'orm', set: { requiresAny: ['db:postgres', 'db:mysql'] }, unset: ['requires'] },
  ]);

  const [entry] = JSON.parse(readFileSync(join(root, 'categories.json'), 'utf8')).categories;
  assert.deepEqual(entry, {
    id: 'orm',
    title: 'ORM',
    area: 'api',
    order: 30,
    preselected: true,
    requiresAny: ['db:postgres', 'db:mysql'],
  });
});
