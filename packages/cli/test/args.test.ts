import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { asksForHelp, findUnknownFlag } from '../src/args.ts';
import { COMMAND, COMMAND_FLAGS, FLAG } from '../src/constants.ts';

test('a flag the command does not read is found, a flag it reads is not', () => {
  assert.equal(findUnknownFlag('matrix', ['--only', 'core-quality', '--jobs', '2']), undefined);
  assert.equal(findUnknownFlag('matrix', ['--ids', 'a,b']), undefined);
  assert.equal(findUnknownFlag('matrix', ['--onyl', 'core-quality']), '--onyl');
  assert.equal(findUnknownFlag('refresh', ['--verify', '--majors', '--dry-run']), undefined);
  assert.equal(findUnknownFlag('refresh', ['--ids', 'a']), '--ids', 'a flag of another command is a typo here');
  assert.equal(findUnknownFlag('status', ['--dry-run']), '--dry-run');
});

test('the value of a flag is not mistaken for a flag, even if it starts with a dash', () => {
  assert.equal(findUnknownFlag('hold', ['pnpm', '--until', '13.1', '--reason', '-x was bad']), undefined);
  assert.equal(findUnknownFlag('create', ['demo', '--modules', 'a,b', '--rigor', 'production']), undefined);
});

test('an unknown command, or none, is left for the command switch to report', () => {
  assert.equal(findUnknownFlag(undefined, ['--whatever']), undefined);
  assert.equal(findUnknownFlag('nope', ['--whatever']), undefined);
});

test('a known command with --help or -h asks for the usage; the help command and unknown ones do not', () => {
  assert.equal(asksForHelp(COMMAND.matrix, [FLAG.help]), true);
  assert.equal(asksForHelp(COMMAND.create, ['demo', FLAG.helpShort]), true);
  assert.equal(asksForHelp(COMMAND.matrix, [FLAG.only, 'x']), false);
  assert.equal(asksForHelp(COMMAND.help, [FLAG.help]), false);
  assert.equal(asksForHelp('nope', [FLAG.help]), false);
});

test('every command has an entry, so none can be forgotten', () => {
  for (const command of Object.values(COMMAND)) assert.ok(command in COMMAND_FLAGS, command);
});
