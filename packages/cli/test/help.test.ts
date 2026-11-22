import { strict as assert } from 'node:assert';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { CANON_ROOT, CATALOG_ENV, COMMAND, COMMAND_FLAGS, FLAG } from '../src/constants.ts';
import { messages } from '../src/messages.ts';
import { EXAMPLE_ROOT } from './fixtures.ts';

const { commands, flags } = messages.commandHelp;
const reference = readFileSync(join(CANON_ROOT, 'docs', 'commands.md'), 'utf8');
const section = (command: string): string => {
  const parts = reference.split(/^## /m).slice(1);
  return parts.find((part) => part.startsWith(`canon ${command}\n`)) ?? '';
};

const canon = (...args: string[]) =>
  spawnSync(process.execPath, [join(CANON_ROOT, 'packages', 'cli', 'src', 'canon.ts'), ...args], {
    encoding: 'utf8',
    env: { ...process.env, NO_COLOR: '1', [CATALOG_ENV]: EXAMPLE_ROOT },
  });

test('every command has help, and every option it reads says what it does', () => {
  for (const command of Object.values(COMMAND)) {
    assert.ok(commands[command].summary.length > 0, command);
    assert.ok(commands[command].usage.length > 0, command);
    assert.ok(commands[command].example.startsWith(`canon ${command}`), command);
    for (const flag of COMMAND_FLAGS[command]) assert.ok(flags[flag]?.text, `${command} ${flag}`);
  }
});

test('docs/commands.md has a section for each command, listing each of its options and its example', () => {
  for (const command of Object.values(COMMAND)) {
    const text = section(command);
    assert.notEqual(text, '', `no section for ${command}`);
    for (const flag of COMMAND_FLAGS[command]) assert.ok(text.includes(`\`${flag}`), `${command} ${flag}`);
    assert.ok(text.includes(commands[command].example), `${command} example`);
  }
});

test('canon <command> --help and canon help <command> print the same usage', () => {
  const viaFlag = canon(COMMAND.matrix, FLAG.help);
  const viaHelp = canon(COMMAND.help, COMMAND.matrix);

  assert.equal(viaFlag.status, 0);
  assert.equal(viaFlag.stdout, viaHelp.stdout);
  for (const line of commands[COMMAND.matrix].usage) assert.ok(viaFlag.stdout.includes(line));
  assert.ok(viaFlag.stdout.includes(FLAG.catalog));
});

test('help for something that is not a command fails and shows the commands', () => {
  const result = canon(COMMAND.help, 'nope');

  assert.equal(result.status, 1);
  assert.match(result.stdout, /Unknown command "nope"/);
  assert.match(result.stdout, new RegExp(`canon ${COMMAND.create} <name>`));
});
