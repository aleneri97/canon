import { stdin, stdout } from 'node:process';
import { createInterface, emitKeypressEvents } from 'node:readline';
import { ERROR_CODE, KEY, SENTINEL, SYMBOL, TERMINAL } from './constants.ts';
import { CanonError, ui } from './core.ts';
import { messages } from './messages.ts';

export const BACK = SENTINEL.back;
export const QUIT = SENTINEL.quit;

const MIN_VISIBLE = 3;
const SELECT_CHROME_LINES = 7;
const DEFAULT_TERMINAL_ROWS = 24;
const FALLBACK_PROMPT = `  ${SYMBOL.prompt} `;

export type Choice = {
  value: string;
  label: string;
  hint?: string;
  recommended?: boolean;
};

export const interactive = (): boolean => stdin.isTTY === true && stdout.isTTY === true;

let fullscreen = false;

// Alternate screen: only what can be acted on is visible, and the terminal is restored on exit.
export const screen = {
  enter(): void {
    if (!interactive() || fullscreen) return;
    stdout.write(TERMINAL.screenEnter);
    fullscreen = true;
    process.once('exit', () => screen.leave());
  },
  leave(): void {
    if (!fullscreen) return;
    stdout.write(`${TERMINAL.cursorShow}${TERMINAL.screenLeave}`);
    fullscreen = false;
  },
};

type Key = { name?: string; ctrl?: boolean; sequence?: string };

// `render` returns the lines to show and `onKey` decides when the question is over.
export async function interact<T>(
  render: () => string[],
  onKey: (key: Key) => { done: true; value: T } | { done: false },
): Promise<T> {
  emitKeypressEvents(stdin);
  stdin.setRawMode(true);
  stdin.resume();
  stdout.write(TERMINAL.cursorHide);

  let painted = 0;

  const paint = (): void => {
    if (fullscreen) stdout.write(TERMINAL.home);
    else if (painted > 0) stdout.write(TERMINAL.moveUp(painted));
    const lines = render();
    for (const line of lines) stdout.write(`${TERMINAL.lineClear}${line}\n`);
    if (fullscreen) stdout.write(TERMINAL.clearBelow);
    painted = lines.length;
  };

  paint();

  try {
    return await new Promise<T>((resolve, reject) => {
      const handler = (_char: string, key: Key = {}): void => {
        // Raw mode does not turn Ctrl-C into SIGINT, so it is handled here.
        if (key.ctrl === true && key.name === KEY.c) {
          cleanup();
          screen.leave();
          stdout.write('\n');
          reject(new Error(messages.errors.cancelled));
          return;
        }

        const result = onKey(key);
        if (result.done) {
          cleanup();
          resolve(result.value);
          return;
        }

        paint();
      };

      const cleanup = (): void => {
        stdin.off('keypress', handler);
      };

      stdin.on('keypress', handler);
    });
  } finally {
    stdin.setRawMode(false);
    stdin.pause();
    stdout.write(TERMINAL.cursorShow);
  }
}

async function askLine(question: string): Promise<string> {
  const rl = createInterface({ input: stdin, output: stdout });

  try {
    // `rl.question` never settles if input closes while waiting; racing the close turns the hang into an error.
    const answer = await new Promise<string>((resolve, reject) => {
      rl.once('close', () => {
        reject(new CanonError(ERROR_CODE.INPUT_CLOSED, messages.errors.inputClosed));
      });
      rl.question(question, resolve);
    });

    return answer.trim();
  } finally {
    rl.close();
  }
}

function listFallback(title: string, choices: Choice[]): void {
  ui.say();
  ui.say(`  ${ui.bold(title)}`);
  ui.say();
  choices.forEach((choice, index) => {
    const hint = choice.hint === undefined ? '' : ui.dim(`  ${choice.hint}`);
    ui.say(`    ${ui.accent(String(index + 1))}  ${choice.label}${hint}`);
  });
  ui.say();
}

const wrapAround = (index: number, step: number, length: number): number => (index + step + length) % length;

export async function select(
  question: string,
  choices: Choice[],
  options: {
    preamble?: string[];
    initial?: string;
    // Esc or ← resolve to `BACK` and q to `QUIT`; the caller decides where back leads.
    back?: boolean;
  } = {},
): Promise<Choice> {
  if (choices.length === 0) throw new Error(messages.errors.noChoices(question));
  if (choices.length === 1) return choices[0] as Choice;

  if (!interactive()) {
    listFallback(question, choices);
    for (;;) {
      const answer = await askLine(FALLBACK_PROMPT);
      const picked = choices[Number.parseInt(answer, 10) - 1];
      if (picked !== undefined) return picked;
      ui.say(ui.dim(`  ${messages.prompt.typeNumber(choices.length)}`));
    }
  }

  const width = Math.max(...choices.map((choice) => choice.label.length));
  const preamble = options.preamble ?? [];

  // A list taller than the terminal scrolls off the top, so only a window around the cursor is drawn.
  const room = (stdout.rows ?? DEFAULT_TERMINAL_ROWS) - preamble.length - SELECT_CHROME_LINES;
  const visible = Math.max(MIN_VISIBLE, Math.min(choices.length, room));
  const initial = choices.findIndex((choice) => choice.value === options.initial);
  let cursor =
    initial >= 0
      ? initial
      : Math.max(
          0,
          choices.findIndex((choice) => choice.recommended === true),
        );
  let top = 0;

  const render = (): string[] => {
    if (cursor < top) top = cursor;
    if (cursor >= top + visible) top = cursor - visible + 1;

    const shown = choices.slice(top, top + visible);

    return [
      '',
      `  ${ui.bold(question)}`,
      ...preamble,
      '',
      ...(top > 0 ? [ui.dim(`    ${SYMBOL.up} ${messages.prompt.moreAbove(top)}`)] : []),
      ...shown.map((choice, offset) => {
        const active = top + offset === cursor;
        const label = choice.label.padEnd(width);
        const hint = choice.hint === undefined ? '' : ui.dim(`  ${choice.hint}`);
        return `  ${active ? ui.accent(SYMBOL.pointer) : ' '} ${active ? ui.accent(label) : label}${hint}`;
      }),
      ...(top + visible < choices.length
        ? [ui.dim(`    ${SYMBOL.down} ${messages.prompt.moreBelow(choices.length - top - visible)}`)]
        : []),
      '',
      ui.dim(`  ${options.back === true ? messages.prompt.selectKeysWithBack : messages.prompt.selectKeys}`),
    ];
  };

  return interact<Choice>(render, (key) => {
    if (options.back === true && (key.name === KEY.escape || key.name === KEY.left)) {
      return { done: true, value: { value: BACK, label: '' } };
    }
    if (options.back === true && key.name === KEY.q) {
      return { done: true, value: { value: QUIT, label: '' } };
    }

    if (key.name === KEY.up || key.name === KEY.k) {
      cursor = wrapAround(cursor, -1, choices.length);
    } else if (key.name === KEY.down || key.name === KEY.j) {
      cursor = wrapAround(cursor, 1, choices.length);
    } else if (key.name === KEY.return) {
      return { done: true, value: choices[cursor] as Choice };
    }

    return { done: false };
  });
}

export async function multiSelect(
  question: string,
  choices: Choice[],
  options: { initial?: string[]; back?: boolean; preamble?: string[] } = {},
): Promise<string[]> {
  if (choices.length === 0) return [];

  if (!interactive()) {
    listFallback(messages.prompt.multiFallbackTitle(question), choices);
    const answer = await askLine(FALLBACK_PROMPT);
    if (answer === '') return [];
    return answer
      .split(/\s+/)
      .map((token) => choices[Number.parseInt(token, 10) - 1])
      .filter((choice): choice is Choice => choice !== undefined)
      .map((choice) => choice.value);
  }

  const width = Math.max(...choices.map((choice) => choice.label.length));
  const marked = new Set<number>(
    choices.flatMap((choice, index) => (options.initial?.includes(choice.value) === true ? [index] : [])),
  );
  let cursor = 0;

  const render = (): string[] => [
    '',
    `  ${ui.bold(question)}`,
    ...(options.preamble ?? []),
    '',
    ...choices.map((choice, index) => {
      const active = index === cursor;
      const box = marked.has(index) ? ui.ok(SYMBOL.markOn) : ui.dim(SYMBOL.markOff);
      const label = active ? ui.accent(choice.label.padEnd(width)) : choice.label.padEnd(width);
      const hint = choice.hint === undefined ? '' : ui.dim(`  ${choice.hint}`);
      return `  ${active ? ui.accent(SYMBOL.pointer) : ' '} ${box} ${label}${hint}`;
    }),
    '',
    ui.dim(`  ${messages.prompt.multiKeys(options.back === true, marked.size)}`),
  ];

  return interact<string[]>(render, (key) => {
    if (options.back === true && key.name === KEY.escape) return { done: true, value: [BACK] };

    if (key.name === KEY.up || key.name === KEY.k) {
      cursor = wrapAround(cursor, -1, choices.length);
    } else if (key.name === KEY.down || key.name === KEY.j) {
      cursor = wrapAround(cursor, 1, choices.length);
    } else if (key.name === KEY.space) {
      if (marked.has(cursor)) marked.delete(cursor);
      else marked.add(cursor);
    } else if (key.name === KEY.a) {
      if (marked.size === choices.length) marked.clear();
      else
        choices.forEach((_choice, index) => {
          marked.add(index);
        });
    } else if (key.name === KEY.return) {
      const chosen = [...marked].sort((a, b) => a - b).map((index) => (choices[index] as Choice).value);
      return { done: true, value: chosen };
    }

    return { done: false };
  });
}

// Readline would break the fullscreen screen and leave Esc without effect, so the line is drawn here. Resolves to `BACK` on Esc.
export async function input(
  question: string,
  options: { initial?: string; hint?: string; preamble?: string[]; required?: boolean } = {},
): Promise<string> {
  if (!interactive()) {
    ui.say();
    ui.say(`  ${ui.bold(question)}${options.initial === undefined ? '' : ui.dim(`  (${options.initial})`)}`);
    const answer = await askLine(FALLBACK_PROMPT);
    return answer === '' ? (options.initial ?? '') : answer;
  }

  let value = options.initial ?? '';
  let warning = '';

  const render = (): string[] => [
    '',
    `  ${ui.bold(question)}`,
    ...(options.preamble ?? []),
    '',
    `  ${ui.accent(SYMBOL.prompt)} ${value}${ui.accent(SYMBOL.caret)}`,
    options.hint === undefined ? '' : ui.dim(`    ${options.hint}`),
    warning === '' ? '' : `    ${ui.warn(warning)}`,
    '',
    ui.dim(`  ${messages.prompt.inputKeys}`),
  ];

  return interact<string>(render, (key) => {
    if (key.name === KEY.escape) return { done: true, value: BACK };
    if (key.name === KEY.return) {
      if (options.required === true && value.trim() === '') {
        warning = messages.prompt.required;
        return { done: false };
      }
      return { done: true, value: value.trim() };
    }
    if (key.name === KEY.backspace) value = value.slice(0, -1);
    else if (key.ctrl !== true && key.sequence !== undefined && key.sequence.length === 1 && key.sequence >= ' ') {
      value += key.sequence;
    }
    warning = '';
    return { done: false };
  });
}
