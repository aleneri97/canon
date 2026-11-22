import { ORDER_STEP } from './constants.ts';

export type Slot = { id: string; order: number };

export type Position = { first: true } | { after: string };

// The board orders inside an area, so a position is computed among that area's categories. A new one takes the middle of
// the gap it lands in; with no gap left it gets none, because renumbering would rewrite every neighbour.
export function orderFor(area: Slot[], position: Position, self?: string): number | undefined {
  const others = area.filter((slot) => slot.id !== self).sort((a, b) => a.order - b.order);
  const orders = others.map((slot) => slot.order);
  const lower = 'first' in position ? 0 : others.find((slot) => slot.id === position.after)?.order;
  if (lower === undefined) return undefined;

  const upper = orders.find((order) => order > lower);
  if (upper === undefined) return lower + ORDER_STEP;

  const middle = lower + Math.floor((upper - lower) / 2);
  return middle > lower ? middle : undefined;
}

// The slot a category sits after, for the initial cursor when moving it.
export function slotBefore(area: Slot[], self: string): string | undefined {
  const sorted = [...area].sort((a, b) => a.order - b.order);
  const index = sorted.findIndex((slot) => slot.id === self);
  return index > 0 ? sorted[index - 1]?.id : undefined;
}
