import { stdout } from 'node:process';
import { CHOICE, KEY, SENTINEL, SYMBOL } from './constants.ts';
import { ui } from './core.ts';
import { messages } from './messages.ts';
import type { Choice } from './prompt.ts';
import { BACK, interact, interactive, QUIT, select } from './prompt.ts';

export const NONE = SENTINEL.none;

const MIN_WINDOW = 6;
const WINDOW_MARGIN = 2;
const DEFAULT_TERMINAL_ROWS = 30;

export type BoardField = {
  kind: 'field';
  id: string;
  label: string;
  options: Choice[];
  value: string;
  optional: boolean;
  detail?: string;
};

export type BoardRow =
  | { kind: 'section'; title: string; hint?: string }
  | BoardField
  | { kind: 'action'; id: string; label: string };

export type BoardSpec = {
  title: string;
  subtitle?: string;
  rows: () => BoardRow[];
  set: (id: string, value: string) => void;
  notice?: () => string | undefined;
};

type Outcome = { type: 'action'; id: string } | { type: 'open'; id: string };

const isSelectable = (row: BoardRow): row is BoardField | { kind: 'action'; id: string; label: string } =>
  row.kind !== 'section';

function cycle(field: BoardField, step: number): string {
  const values = [...field.options.map((option) => option.value), ...(field.optional ? [NONE] : [])];
  const index = values.indexOf(field.value);
  return values[(index + step + values.length) % values.length] ?? field.value;
}

function toggle(field: BoardField): string {
  if (field.value !== NONE) return field.optional ? NONE : field.value;
  const recommended = field.options.find((option) => option.recommended === true) ?? field.options[0];
  return recommended?.value ?? NONE;
}

// Resolves to the chosen action id, or `back` (Esc) / `quit` (q).
export async function board(spec: BoardSpec): Promise<string> {
  if (!interactive()) return CHOICE.continue;

  let focus = 0;

  for (;;) {
    const render = (): string[] => {
      const rows = spec.rows();
      const selectable = rows.filter(isSelectable);
      focus = Math.min(focus, selectable.length - 1);
      const focused = selectable[focus];

      const fields = rows.filter((row): row is BoardField => row.kind === 'field');
      const labelWidth = Math.max(...fields.map((field) => field.label.length));
      const valueWidth = Math.max(
        ...fields.flatMap((field) => field.options.map((option) => option.label.length)),
        messages.board.none.length,
      );

      const body: { line: string; focused: boolean }[] = rows.map((row) => {
        if (row.kind === 'section') {
          const hint = row.hint === undefined ? '' : ui.dim(`  ${row.hint}`);
          return { line: `\n  ${ui.accent(row.title)}${hint}`, focused: false };
        }

        const active = row === focused;
        const pointer = active ? ui.accent(SYMBOL.pointer) : ' ';

        if (row.kind === 'action') {
          return { line: `\n  ${pointer} ${active ? ui.accent(row.label) : ui.bold(row.label)}`, focused: active };
        }

        const current = row.options.find((option) => option.value === row.value);
        const text = current === undefined ? messages.board.none : current.label;
        const arrows = active && row.options.length + (row.optional ? 1 : 0) > 1;
        const value = current === undefined ? ui.dim(text.padEnd(valueWidth)) : text.padEnd(valueWidth);
        const shown = arrows
          ? `${ui.accent(SYMBOL.arrowLeft)} ${value} ${ui.accent(SYMBOL.arrowRight)}`
          : `  ${value}  `;
        const detail = row.detail === undefined || current === undefined ? '' : ui.dim(`  ${row.detail}`);
        const label = active ? ui.accent(row.label.padEnd(labelWidth)) : ui.dim(row.label.padEnd(labelWidth));

        return { line: `  ${pointer} ${label}  ${shown}${detail}`, focused: active };
      });

      // A section entry holds a blank line plus its title, so it counts as two lines.
      const lines = body.flatMap((entry) => entry.line.split('\n').map((line) => ({ line, focused: entry.focused })));
      const notice = spec.notice?.();
      const header = [
        '',
        `  ${ui.bold(spec.title)}${spec.subtitle === undefined ? '' : ui.dim(`  ${spec.subtitle}`)}`,
        notice === undefined ? '' : `  ${ui.warn(notice)}`,
      ];

      const focusedField = focused?.kind === 'field' ? focused : undefined;
      const option = focusedField?.options.find((candidate) => candidate.value === focusedField.value);
      const footer = ['', `  ${ui.dim(option?.hint ?? ' ')}`, ui.dim(`  ${messages.board.keys}`)];

      const room = Math.max(
        MIN_WINDOW,
        (stdout.rows ?? DEFAULT_TERMINAL_ROWS) - header.length - footer.length - WINDOW_MARGIN,
      );
      const at = Math.max(
        0,
        lines.findIndex((entry) => entry.focused),
      );
      const top = Math.min(Math.max(0, at - Math.floor(room / 2)), Math.max(0, lines.length - room));
      const shown = lines.slice(top, top + room).map((entry) => entry.line);

      return [
        ...header,
        top > 0 ? ui.dim(`    ${messages.board.linesAbove(top)}`) : '',
        ...shown,
        top + room < lines.length ? ui.dim(`    ${messages.board.linesBelow(lines.length - top - room)}`) : '',
        ...footer,
      ];
    };

    const outcome = await interact<Outcome>(render, (key) => {
      const selectable = spec.rows().filter(isSelectable);
      const focused = selectable[focus];

      if (key.name === KEY.up || key.name === KEY.k) focus = (focus - 1 + selectable.length) % selectable.length;
      else if (key.name === KEY.down || key.name === KEY.j) focus = (focus + 1) % selectable.length;
      else if (key.name === KEY.escape) return { done: true, value: { type: 'action', id: CHOICE.back } };
      else if (key.name === KEY.q) return { done: true, value: { type: 'action', id: CHOICE.quit } };
      else if (focused?.kind === 'action' && key.name === KEY.return) {
        return { done: true, value: { type: 'action', id: focused.id } };
      } else if (focused?.kind === 'field') {
        if (key.name === KEY.left || key.name === KEY.h) spec.set(focused.id, cycle(focused, -1));
        else if (key.name === KEY.right || key.name === KEY.l) spec.set(focused.id, cycle(focused, 1));
        else if (key.name === KEY.space) spec.set(focused.id, toggle(focused));
        else if (key.name === KEY.return) return { done: true, value: { type: 'open', id: focused.id } };
      }

      return { done: false };
    });

    if (outcome.type === 'action') return outcome.id;

    const field = spec
      .rows()
      .find((row): row is BoardField => row.kind === 'field' && row.id === outcome.id) as BoardField;
    const picked = await select(
      field.label,
      [...field.options, ...(field.optional ? [{ value: NONE, label: messages.board.none }] : [])],
      { initial: field.value, back: true },
    );
    // Back from the list returns to the board unchanged; quit leaves everything.
    if (picked.value === QUIT) return CHOICE.quit;
    if (picked.value !== BACK) spec.set(field.id, picked.value);
  }
}
