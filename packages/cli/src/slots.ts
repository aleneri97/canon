import { ERROR_CODE } from './constants.ts';
import { CanonError } from './core.ts';
import { messages } from './messages.ts';

// The marker may follow any comment prefix, so a slot lives in TypeScript, YAML or HTML alike.
const MARKER_LINE = (word: string): RegExp =>
  new RegExp(String.raw`^(\s*)(?://|#|<!--)\s*canon:${word}\s+([A-Za-z0-9_-]+)\s*(?:-->)?\s*$`);
const SLOT_LINE = MARKER_LINE('slot');
const FILL_LINE = MARKER_LINE('fill');

export type Fill = { module: string; block: string; body: string };

// Each entry is the section of one block for one slot, in the order the caller gives the blocks.
type Section = { module: string; slot: string; text: string };

export function slotNames(skeleton: string, path: string): string[] {
  const names: string[] = [];
  for (const line of skeleton.split('\n')) {
    const slot = SLOT_LINE.exec(line)?.[2];
    if (slot === undefined) continue;
    if (names.includes(slot)) throw new CanonError(ERROR_CODE.SLOT_INVALID, messages.slots.duplicate(path, slot));
    names.push(slot);
  }
  return names;
}

export function fillNames(body: string): string[] {
  return body.split('\n').flatMap((line) => FILL_LINE.exec(line)?.[2] ?? []);
}

function sectionsOf(fill: Fill, path: string): Section[] {
  const sections: Section[] = [];
  let current: { slot: string; lines: string[] } | undefined;

  const close = (): void => {
    if (current !== undefined)
      sections.push({ module: fill.module, slot: current.slot, text: current.lines.join('\n') });
  };

  for (const line of fill.body.split('\n')) {
    const slot = FILL_LINE.exec(line)?.[2];
    if (slot !== undefined) {
      close();
      current = { slot, lines: [] };
    } else if (current !== undefined) {
      current.lines.push(line);
    } else if (line.trim() !== '') {
      throw new CanonError(ERROR_CODE.SLOT_INVALID, messages.slots.invalidBlock(path, fill.module, fill.block));
    }
  }
  close();

  return sections;
}

// A section keeps the blank lines inside it (two statements stay apart) and loses the ones around it.
function trimBlank(lines: string[]): string[] {
  const first = lines.findIndex((line) => line.trim() !== '');
  if (first === -1) return [];
  const last = lines.findLastIndex((line) => line.trim() !== '');
  return lines.slice(first, last + 1);
}

// A filled line keeps the slot's indentation and is never deduplicated; an empty slot leaves no trace.
export function fillSlots(skeleton: string, fills: Fill[], path: string): string {
  const known = slotNames(skeleton, path);
  const sections = fills.flatMap((fill) => sectionsOf(fill, path));

  for (const section of sections) {
    if (!known.includes(section.slot)) {
      throw new CanonError(ERROR_CODE.SLOT_UNKNOWN, messages.slots.unknown(path, section.module, section.slot, known));
    }
  }

  return skeleton
    .split('\n')
    .flatMap((line) => {
      const match = SLOT_LINE.exec(line);
      if (match === null) return [line];
      const [, indent = '', slot] = match;

      return sections
        .filter((section) => section.slot === slot)
        .flatMap((section) => trimBlank(section.text.split('\n')))
        .map((text) => (text.trim() === '' ? '' : `${indent}${text}`));
    })
    .join('\n');
}
