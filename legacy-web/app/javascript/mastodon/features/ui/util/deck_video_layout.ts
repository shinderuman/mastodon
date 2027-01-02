import type { DeckColumnDefinition, DeckSlot } from './deck_layout';
import { DECK_ROUTE_COLUMN } from './deck_layout';

export type DeckVideoMode = 'hidden' | 'standard' | 'wide';

export const nextDeckVideoMode = (mode: DeckVideoMode): DeckVideoMode =>
  mode === 'hidden' ? 'standard' : mode === 'standard' ? 'wide' : 'hidden';

const members = (slot: DeckSlot): string[] => {
  switch (slot.kind) {
    case 'column':
      return slot.hidden ? [] : [slot.uuid];
    case 'group':
      return [slot.group.top, slot.group.bottom];
    case 'route':
      return [DECK_ROUTE_COLUMN];
    case 'split':
      return [];
  }
};

const singleSlot = (uuid: string): DeckSlot =>
  uuid === DECK_ROUTE_COLUMN ? { kind: 'route' } : { kind: 'column', uuid };

// Build a temporary wide layout from the already-rendered deck order. The
// original saved layout, column swap, and split settings remain authoritative.
export function wideVideoLayout(
  slots: DeckSlot[],
  columns: DeckColumnDefinition[],
  routeIsHome: boolean,
): DeckSlot[] {
  const compose = columns.find((column) => column.id === 'COMPOSE')?.uuid;
  const home =
    columns.find((column) => column.id === 'HOME')?.uuid ??
    (routeIsHome ? DECK_ROUTE_COLUMN : undefined);
  if (!compose || !home) return slots;
  const composeIndex = slots.findIndex((slot) =>
    members(slot).includes(compose),
  );
  const homeIndex = slots.findIndex((slot) => members(slot).includes(home));
  const composeSlot = slots[composeIndex];
  const homeSlot = slots[homeIndex];
  if (!composeSlot || !homeSlot) return slots;

  const displaced = members(composeSlot).find(
    (uuid) => uuid !== compose && uuid !== home,
  );
  const topPercent =
    composeSlot.kind === 'group'
      ? composeSlot.group.top === compose
        ? composeSlot.group.topPercent
        : 100 - composeSlot.group.topPercent
      : 50;
  const stack: DeckSlot = {
    kind: 'group',
    group: { top: compose, bottom: home, topPercent, anchor: compose },
  };

  return slots.flatMap<DeckSlot>((slot, index) => {
    if (index === composeIndex) return [stack];
    if (index !== homeIndex) return [slot];
    if (slot.kind === 'group') {
      const other =
        slot.group.top === home ? slot.group.bottom : slot.group.top;
      if (!displaced) return [singleSlot(other)];
      return [
        {
          kind: 'group',
          group: {
            ...slot.group,
            top: slot.group.top === home ? displaced : slot.group.top,
            bottom: slot.group.bottom === home ? displaced : slot.group.bottom,
            anchor: slot.group.anchor === home ? displaced : slot.group.anchor,
          },
        },
      ];
    }
    return displaced ? [singleSlot(displaced)] : [];
  });
}

export function videoSlotPosition(
  slots: DeckSlot[],
  columns: DeckColumnDefinition[],
  wide: boolean,
): number {
  if (wide) {
    const compose = columns.find((column) => column.id === 'COMPOSE')?.uuid;
    const index = slots.findIndex(
      (slot) => compose && members(slot).includes(compose),
    );
    if (index >= 0) return index + 1;
  }
  let visible = 0;
  const limit = wide ? 1 : 2;
  for (const [index, slot] of slots.entries()) {
    if (slot.kind === 'column' && slot.hidden) continue;
    visible++;
    if (visible === limit) return index + 1;
  }
  return slots.length;
}
