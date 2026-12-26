export interface DeckColumnDefinition {
  uuid: string;
  id: string;
  params?: { id?: string; other?: Record<string, unknown> } | null;
}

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

export interface DeckLayout {
  groups: DeckColumnGroup[];
  splits: Record<string, DeckColumnSplit>;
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

export const deckGroupAnchor = (group: DeckColumnGroup) =>
  group.anchor === group.bottom ? group.bottom : group.top;

const otherGroupMember = (group: DeckColumnGroup) =>
  deckGroupAnchor(group) === group.top ? group.bottom : group.top;

export function normalizeDeckLayout(
  columns: DeckColumnDefinition[],
  layout?: Partial<DeckLayout>,
): DeckLayout {
  const ids = new Set(columns.map((column) => column.uuid));
  const groups: DeckColumnGroup[] = [];
  const grouped = new Set<string>();
  const splits: DeckLayout['splits'] = {};

  for (const group of layout?.groups ?? []) {
    if (
      !ids.has(group.top) ||
      !ids.has(group.bottom) ||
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

  return { groups, splits };
}

// The saved column order remains the source of truth. Keep the group's
// horizontal anchor when swapping its rows. Split views can follow either member.
export function buildDeckLayout(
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

  return [...slots, { kind: 'route' }, ...deferred];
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
      index += [slot.group.top, slot.group.bottom].filter(
        (id) => id !== compose,
      ).length;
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
  return units.flat();
}
