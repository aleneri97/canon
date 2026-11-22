import { COMMAND, COMMAND_FLAGS, FLAG, VALUE_FLAGS } from './constants.ts';

export const isKnownCommand = (command: string): command is keyof typeof COMMAND_FLAGS => command in COMMAND_FLAGS;

// The first argument after the command that looks like a flag and that the command does not read.
export function findUnknownFlag(command: string | undefined, rest: string[]): string | undefined {
  if (command === undefined || !isKnownCommand(command)) return undefined;
  const allowed = COMMAND_FLAGS[command];
  for (let index = 0; index < rest.length; index += 1) {
    const arg = rest[index] ?? '';
    if (VALUE_FLAGS.includes(arg)) {
      if (!allowed.includes(arg)) return arg;
      index += 1;
      continue;
    }
    if (arg.startsWith('-') && !allowed.includes(arg) && arg !== FLAG.help && arg !== FLAG.helpShort) return arg;
  }
  return undefined;
}

// `canon <command> --help` shows the usage instead of running the command.
export const asksForHelp = (command: string | undefined, rest: string[]): boolean =>
  command !== undefined &&
  command !== COMMAND.help &&
  command in COMMAND_FLAGS &&
  rest.some((arg) => arg === FLAG.help || arg === FLAG.helpShort);
