import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { compare, describeRange, highest, isStable, parse, satisfies } from '../src/semver.ts';

test('partial versions fill with zeros, and a v prefix is accepted', () => {
  assert.deepEqual(parse('7.1'), { major: 7, minor: 1, patch: 0, prerelease: '' });
  assert.deepEqual(parse('v24'), { major: 24, minor: 0, patch: 0, prerelease: '' });
  assert.equal(parse('soon'), undefined);
});

test('a prerelease sorts before its release and is not stable', () => {
  assert.ok(compare('7.1.0-dev.20260924.1', '7.1.0') < 0);
  assert.ok(compare('7.1.0-dev.20260924.1', '7.0.2') > 0);
  assert.equal(isStable('7.1.0-dev.20260924.1'), false);
  assert.equal(isStable('7.0.2'), true);
});

test('numbers compare as numbers, not as text', () => {
  assert.ok(compare('2.5.14', '2.5.5') > 0);
  assert.ok(compare('26', '24') > 0);
  assert.equal(compare('7.1', '7.1.0'), 0);
  assert.equal(highest(['2.5.5', '2.5.14', '2.5.9']), '2.5.14');
});

test('ranges read the way npm writes peer dependencies', () => {
  assert.ok(satisfies('6.0.3', '>=6.0 <6.1'));
  assert.ok(!satisfies('6.1.0', '>=6.0 <6.1'));
  assert.ok(!satisfies('7.0.2', '>=6.0 <6.1'));
  assert.ok(satisfies('5.0.1', '^4.0.8 || ^5.0.0'));
  assert.ok(!satisfies('4.0.7', '^4.0.8 || ^5.0.0'));
  assert.ok(satisfies('0.2.9', '^0.2.3') && !satisfies('0.3.0', '^0.2.3'));
  assert.ok(satisfies('6.0.9', '~6.0.2') && !satisfies('6.1.0', '~6.0.2'));
  assert.ok(satisfies('6.9.0', '6') && satisfies('6.0.4', '6.0.x') && satisfies('9.9.9', '*'));
  assert.ok(satisfies('7.0.0', '> 6.9') && !satisfies('6.9.5', '>6.9'), 'a partial > means past the whole line');
  assert.ok(satisfies('6.1.0', '<=6.1') && !satisfies('6.2.0', '<=6.1'));
  assert.equal(satisfies('6.0.0', 'soon'), false);
});

test('a prerelease only satisfies a range that names a prerelease of the same version', () => {
  assert.ok(!satisfies('6.0.1-rc.1', '>=6.0 <6.1'));
  assert.ok(satisfies('6.0.1-rc.2', '>=6.0.1-rc.1 <6.1'));
});

test('a range covering one minor or one major line reads as 6.0.x or 6.x', () => {
  assert.equal(describeRange('>=6.0 <6.1'), '6.0.x');
  assert.equal(describeRange('~6.0'), '6.0.x');
  assert.equal(describeRange('^22.0.0'), '22.x');
  assert.equal(describeRange('~6.0.2'), '~6.0.2');
  assert.equal(describeRange('^4.0.8 || ^5.0.0'), '^4.0.8 || ^5.0.0');
});
