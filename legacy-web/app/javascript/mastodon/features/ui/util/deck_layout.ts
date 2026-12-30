export interface DeckColumnDefinition {
  uuid: string;
  id: string;
  params?: { id?: string; other?: Record<string, unknown> } | null;
}

// The unpinned, current route has a stable layout identity even as its content changes.
export const DECK_ROUTE_COLUMN = 'route';

export interface DeckColumnGroup {
  top: string;
  bottom: string;
  topPercent: number;
  anchor?: string;
}

export interface DeckColumnSplit {
  count: number;
  after: string;
  showSource: boolean;
  sourceAtEnd: boolean;
}

export type DeckSwapTarget =
  | `column:${string}`
  | `split:${string}`
  | `group:${string}`
  | 'route';

type DeckRoutePosition = Exclude<DeckSwapTarget, 'route'> | 'start';

export interface DeckColumnSwap {
  first: DeckSwapTarget;
  second: DeckSwapTarget;
  active: boolean;
  routeAfter?: DeckRoutePosition;
}

export interface DeckLayout {
  groups: DeckColumnGroup[];
  splits: Record<string, DeckColumnSplit>;
  swap?: DeckColumnSwap;
  routeAfter?: DeckRoutePosition;
}

export type DeckSlot =
  | { kind: 'column'; uuid: string; hidden?: boolean }
  | { kind: 'split'; uuid: string; index: number }
  | { kind: 'group'; group: DeckColumnGroup }
  | { kind: 'route' };

const splittableColumns = new Set([
  'HOME',
  'HASHTAG',
  'LIST',
  'PUBLIC',
  'REMOTE',
  'COMMUNITY',
  'FAVOURITES',
  'BOOKMARKS',
]);

export const canSplitColumn = (columnId: string) =>
  splittableColumns.has(columnId);

export const defaultSplit = (uuid: string): DeckColumnSplit => ({
  count: 2,
  after: uuid,
  showSource: true,
  sourceAtEnd: false,
});

export const deckGroupAnchor = (group: DeckColumnGroup) => {
  if (group.top === DECK_ROUTE_COLUMN) return group.bottom;
  if (group.bottom === DECK_ROUTE_COLUMN) return group.top;
  return group.anchor === group.bottom ? group.bottom : group.top;
};

export const isRouteGroup = (group: DeckColumnGroup) =>
  group.top === DECK_ROUTE_COLUMN || group.bottom === DECK_ROUTE_COLUMN;

const otherGroupMember = (group: DeckColumnGroup) =>
  deckGroupAnchor(group) === group.top ? group.bottom : group.top;

export function normalizeDeckLayout(
  columns: DeckColumnDefinition[],
  layout?: Partial<DeckLayout>,
): DeckLayout {
  const ids = new Set(columns.map((column) => column.uuid));
  const groupIds = new Set([...ids, DECK_ROUTE_COLUMN]);
  const groups: DeckColumnGroup[] = [];
  const grouped = new Set<string>();
  const splits: DeckLayout['splits'] = {};

  for (const group of layout?.groups ?? []) {
    if (
      !groupIds.has(group.top) ||
      !groupIds.has(group.bottom) ||
      group.top === group.bottom ||
      grouped.has(group.top) ||
      grouped.has(group.bottom)
    )
      continue;

    groups.push({
      ...group,
      topPercent: Math.min(90, Math.max(10, group.topPercent || 50)),
    });
    grouped.add(group.top);
    grouped.add(group.bottom);
  }

  for (const column of columns) {
    const split: Partial<DeckColumnSplit> | undefined =
      layout?.splits?.[column.uuid];
    if (
      !split ||
      !canSplitColumn(column.id) ||
      typeof split.count !== 'number' ||
      !Number.isInteger(split.count) ||
      split.count < 2
    )
      continue;

    splits[column.uuid] = {
      count: Math.min(split.count, 8),
      after: split.after && ids.has(split.after) ? split.after : column.uuid,
      showSource: split.showSource ?? true,
      sourceAtEnd: split.sourceAtEnd ?? false,
    };
  }

  const normalized: DeckLayout = { groups, splits };
  const routeAfter = layout?.routeAfter;
  const routeGroup = groups.find(isRouteGroup);
  if (
    routeAfter &&
    (routeAfter === 'start' ||
      (routeGroup && routeAfter === `column:${deckGroupAnchor(routeGroup)}`) ||
      deckSwapTargets(columns, normalized).some(
        ({ key }) => key === routeAfter,
      ))
  ) {
    normalized.routeAfter = routeAfter;
  }
  if (layout?.swap) {
    const { first, second, active } = layout.swap;
    const targets = new Set(
      deckSwapTargets(columns, normalized).map((target) => target.key),
    );
    if (first !== second && targets.has(first) && targets.has(second)) {
      normalized.swap = { first, second, active };
      const swappedRouteAfter = layout.swap.routeAfter;
      if (
        (first === 'route' || second === 'route') &&
        swappedRouteAfter &&
        (swappedRouteAfter === 'start' ||
          (routeGroup &&
            swappedRouteAfter === `column:${deckGroupAnchor(routeGroup)}`) ||
          targets.has(swappedRouteAfter))
      ) {
        normalized.swap.routeAfter = swappedRouteAfter;
      }
    }
  }
  return normalized;
}

// The saved column order remains the source of truth. Keep the group's
// horizontal anchor when swapping its rows. Split views can follow either member.
function buildBaseDeckLayout(
  columns: DeckColumnDefinition[],
  layout: DeckLayout,
): DeckSlot[] {
  const groups = new Map(
    layout.groups
      .filter(({ top, bottom }) =>
        [top, bottom].every((uuid) => {
          const split = layout.splits[uuid];
          return !split || (split.showSource && !split.sourceAtEnd);
        }),
      )
      .map((group) => [deckGroupAnchor(group), group]),
  );
  const otherMembers = new Set([...groups.values()].map(otherGroupMember));
  const slots: DeckSlot[] = [];
  const deferred: DeckSlot[] = [];

  for (const { uuid } of columns) {
    if (otherMembers.has(uuid)) continue;

    const group = groups.get(uuid);
    const split = layout.splits[uuid];
    const source: DeckSlot = { kind: 'column', uuid };
    if (group) {
      slots.push({ kind: 'group', group });
    } else if (split?.sourceAtEnd && split.showSource) {
      // Keep the original timeline after the route column.
      deferred.push(source);
    } else {
      slots.push(
        split?.showSource === false ? { ...source, hidden: true } : source,
      );
    }

    const anchors = group ? [group.top, group.bottom] : [uuid];
    for (const column of columns) {
      const config = layout.splits[column.uuid];
      if (config && anchors.includes(config.after)) {
        for (let index = 0; index < config.count; index++) {
          slots.push({ kind: 'split', uuid: column.uuid, index });
        }
      }
    }
  }

  const groupedRoute = [...groups.values()].some(isRouteGroup);
  const defaultSlots: DeckSlot[] = [
    ...slots,
    ...(groupedRoute ? [] : [{ kind: 'route' as const }]),
    ...deferred,
  ];
  return placeDeckRoute(defaultSlots, layout.routeAfter);
}

// Each contiguous run of split slots is a single swappable placement. Hidden
// sources remain mounted at their normal slots and are never swap targets.
function deckBlocks(slots: DeckSlot[]): DeckSlot[][] {
  const blocks: DeckSlot[][] = [];
  for (const slot of slots) {
    const previous = blocks.at(-1);
    const first = previous?.[0];
    if (
      previous &&
      first?.kind === 'split' &&
      slot.kind === 'split' &&
      first.uuid === slot.uuid
    ) {
      previous.push(slot);
    } else {
      blocks.push([slot]);
    }
  }
  return blocks;
}

function swapTargetKey(slot: DeckSlot): DeckSwapTarget | undefined {
  switch (slot.kind) {
    case 'column':
      return slot.hidden ? undefined : `column:${slot.uuid}`;
    case 'split':
      return `split:${slot.uuid}`;
    case 'group':
      // Keep the route's swap target when it is stacked or separated.
      return isRouteGroup(slot.group)
        ? 'route'
        : `group:${deckGroupAnchor(slot.group)}`;
    case 'route':
      return 'route';
  }
}

function placeDeckRoute(
  slots: DeckSlot[],
  after?: DeckRoutePosition,
): DeckSlot[] {
  if (!after || !slots.some((slot) => slot.kind === 'route')) return slots;
  const blocks = deckBlocks(slots.filter((slot) => slot.kind !== 'route'));
  const anchor = blocks.findIndex(
    (block) => block[0] && swapTargetKey(block[0]) === after,
  );
  if (after !== 'start' && anchor < 0) return slots;
  blocks.splice(anchor + 1, 0, [{ kind: 'route' }]);
  return blocks.flat();
}

export function deckSwapTargets(
  columns: DeckColumnDefinition[],
  layout: DeckLayout,
) {
  return deckBlocks(buildBaseDeckLayout(columns, layout)).flatMap((block) => {
    const slot = block[0];
    if (!slot) return [];
    const key = swapTargetKey(slot);
    return key ? [{ key, slot }] : [];
  });
}

export function buildDeckLayout(
  columns: DeckColumnDefinition[],
  layout: DeckLayout,
): DeckSlot[] {
  const slots = buildBaseDeckLayout(columns, layout);
  if (!layout.swap?.active) return slots;

  const { first, second } = layout.swap;
  const blocks = deckBlocks(slots);
  const firstIndex = blocks.findIndex(
    (block) => block[0] && swapTargetKey(block[0]) === first,
  );
  const secondIndex = blocks.findIndex(
    (block) => block[0] && swapTargetKey(block[0]) === second,
  );
  const firstBlock = blocks[firstIndex];
  const secondBlock = blocks[secondIndex];
  if (!firstBlock || !secondBlock || firstIndex === secondIndex) return slots;

  blocks[firstIndex] = secondBlock;
  blocks[secondIndex] = firstBlock;
  return placeDeckRoute(blocks.flat(), layout.swap.routeAfter);
}

// A route moves over visible blocks, not individual split lanes or hidden sources.
export function moveDeckRoute(
  columns: DeckColumnDefinition[],
  layout: DeckLayout,
  direction: -1 | 1,
): DeckLayout {
  const slots = buildDeckLayout(columns, layout);
  if (slots.some((slot) => slot.kind === 'group' && isRouteGroup(slot.group)))
    return layout;

  const targets = deckBlocks(slots)
    .flatMap((block) => (block[0] ? [swapTargetKey(block[0])] : []))
    .filter((key): key is DeckSwapTarget => !!key);
  const index = targets.indexOf('route');
  const next = index + direction;
  if (index < 0 || next < 0 || next >= targets.length) return layout;

  const swap = layout.swap;
  if (swap?.active && (swap.first === 'route' || swap.second === 'route')) {
    const anchor = targets.filter(
      (key): key is Exclude<DeckSwapTarget, 'route'> => key !== 'route',
    )[next - 1];
    return { ...layout, swap: { ...swap, routeAfter: anchor ?? 'start' } };
  }

  // A swap of two other blocks preserves the route's horizontal index.
  const baseTargets = deckSwapTargets(columns, layout).filter(
    ({ key }) => key !== 'route',
  );
  const anchor = baseTargets[next - 1]?.key;
  return {
    ...layout,
    routeAfter: anchor && anchor !== 'route' ? anchor : 'start',
  };
}

export const splitSlotKey = (uuid: string, index: number) =>
  `${uuid}:split:${index}`;

export function deckRouteIndex(
  columns: DeckColumnDefinition[],
  layout: DeckLayout,
) {
  const compose = columns.find((column) => column.id === 'COMPOSE')?.uuid;
  let index = 1;
  for (const slot of buildDeckLayout(columns, layout)) {
    if (slot.kind === 'route') break;
    if (slot.kind === 'group') {
      for (const id of [slot.group.top, slot.group.bottom]) {
        if (id === DECK_ROUTE_COLUMN) return index;
        if (id !== compose) index++;
      }
    } else if (
      slot.kind === 'split' ||
      (!slot.hidden && slot.uuid !== compose)
    ) {
      index++;
    }
  }
  return index;
}

export function partitionTimelineEntries<T>(
  items: T[],
  count: number,
  lane: number,
  classify: (item: T) => 'post' | 'gap' | 'other',
): { id: T; index: number }[] {
  let postIndex = 0;
  return items.flatMap((id, index) => {
    const type = classify(id);
    const include =
      type === 'gap' ||
      (type === 'other' ? lane === 0 : postIndex++ % count === lane);
    return include ? [{ id, index }] : [];
  });
}

export function moveDeckColumn(
  columns: DeckColumnDefinition[],
  layout: DeckLayout,
  uuid: string,
  direction: number,
): string[] {
  const groups = new Map(
    layout.groups.map((group) => [deckGroupAnchor(group), group]),
  );
  const otherMembers = new Set(layout.groups.map(otherGroupMember));
  const units = columns
    .filter((column) => !otherMembers.has(column.uuid))
    .map(({ uuid: id }) => {
      const group = groups.get(id);
      return group ? [group.top, group.bottom] : [id];
    });
  const index = units.findIndex((unit) => unit.includes(uuid));
  const target = index + direction;
  if (index < 0 || target < 0 || target >= units.length)
    return columns.map((column) => column.uuid);

  const [unit] = units.splice(index, 1);
  if (unit) units.splice(target, 0, unit);
  return units.flat().filter((id) => id !== DECK_ROUTE_COLUMN);
}
