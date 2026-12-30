import { describe, expect, it } from 'vitest';

import {
  buildDeckLayout,
  deckRouteIndex,
  deckSwapTargets,
  defaultSplit,
  moveDeckColumn,
  moveDeckRoute,
  normalizeDeckLayout,
  partitionTimelineEntries,
} from '../deck_layout';

const columns = [
  { id: 'COMPOSE', uuid: 'compose' },
  { id: 'HOME', uuid: 'home' },
  { id: 'NOTIFICATIONS', uuid: 'notifications' },
  { id: 'HASHTAG', uuid: 'ai' },
  { id: 'HASHTAG', uuid: 'food' },
  { id: 'HASHTAG', uuid: 'birds' },
  { id: 'LIST', uuid: 'bot' },
  { id: 'LIST', uuid: 'rss1' },
  { id: 'LIST', uuid: 'rss2' },
  { id: 'LIST', uuid: 'rss3' },
];

describe('deck layout', () => {
  it('keeps the existing column order for accounts without layout settings', () => {
    expect(buildDeckLayout(columns, normalizeDeckLayout(columns))).toEqual([
      ...columns.map(({ uuid }) => ({ kind: 'column', uuid })),
      { kind: 'route' },
    ]);
  });

  it('reproduces the combined and split deck, including the original after the route', () => {
    const groups = [
      { top: 'compose', bottom: 'notifications', topPercent: 55 },
      { top: 'food', bottom: 'birds', topPercent: 50 },
      { top: 'bot', bottom: 'rss1', topPercent: 50 },
      { top: 'rss2', bottom: 'rss3', topPercent: 50 },
    ];
    const layout = normalizeDeckLayout(columns, {
      groups,
      splits: {
        ai: {
          ...defaultSplit('ai'),
          count: 3,
          after: 'home',
          sourceAtEnd: true,
        },
      },
    });

    expect(buildDeckLayout(columns, layout)).toEqual([
      { kind: 'group', group: groups[0] },
      { kind: 'column', uuid: 'home' },
      ...[0, 1, 2].map((index) => ({ kind: 'split', uuid: 'ai', index })),
      ...groups.slice(1).map((group) => ({ kind: 'group', group })),
      { kind: 'route' },
      { kind: 'column', uuid: 'ai' },
    ]);
    expect(moveDeckColumn(columns, layout, 'birds', 1)).toEqual([
      'compose',
      'notifications',
      'home',
      'ai',
      'bot',
      'rss1',
      'food',
      'birds',
      'rss2',
      'rss3',
    ]);
  });

  it('keeps a hidden source mounted and puts split views after the selected group', () => {
    const group = { top: 'compose', bottom: 'notifications', topPercent: 50 };
    const layout = normalizeDeckLayout(columns, {
      groups: [group],
      splits: {
        ai: {
          ...defaultSplit('ai'),
          after: 'notifications',
          showSource: false,
        },
      },
    });

    expect(buildDeckLayout(columns, layout).slice(0, 5)).toEqual([
      { kind: 'group', group },
      { kind: 'split', uuid: 'ai', index: 0 },
      { kind: 'split', uuid: 'ai', index: 1 },
      { kind: 'column', uuid: 'home' },
      { kind: 'column', uuid: 'ai', hidden: true },
    ]);
  });

  it('keeps the horizontal group position when its rows are swapped', () => {
    const group = {
      top: 'notifications',
      bottom: 'compose',
      anchor: 'compose',
      topPercent: 45,
    };
    const layout = normalizeDeckLayout(columns, {
      groups: [group],
      splits: {
        ai: { ...defaultSplit('ai'), after: 'home', sourceAtEnd: true },
      },
    });
    expect(buildDeckLayout(columns, layout).slice(0, 4)).toEqual([
      { kind: 'group', group },
      { kind: 'column', uuid: 'home' },
      { kind: 'split', uuid: 'ai', index: 0 },
      { kind: 'split', uuid: 'ai', index: 1 },
    ]);
    expect(deckRouteIndex(columns, layout)).toBe(11);
    expect(
      moveDeckColumn(columns, layout, 'notifications', 1).slice(0, 3),
    ).toEqual(['home', 'notifications', 'compose']);
  });

  it('drops invalid groups and split settings after their columns are removed', () => {
    const layout = normalizeDeckLayout(columns.slice(0, 4), {
      groups: [
        { top: 'compose', bottom: 'notifications', topPercent: 50 },
        { top: 'home', bottom: 'notifications', topPercent: 50 },
        { top: 'food', bottom: 'birds', topPercent: 50 },
      ],
      splits: {
        ai: { ...defaultSplit('ai'), after: 'food' },
        bot: defaultSplit('bot'),
        notifications: defaultSplit('notifications'),
      },
    });
    expect(layout).toEqual({
      groups: [{ top: 'compose', bottom: 'notifications', topPercent: 50 }],
      splits: { ai: defaultSplit('ai') },
    });
  });

  it('swaps whole split blocks of different counts without changing their source slots', () => {
    const layout = normalizeDeckLayout(columns, {
      splits: {
        ai: {
          ...defaultSplit('ai'),
          count: 3,
          after: 'home',
          showSource: false,
        },
        food: {
          ...defaultSplit('food'),
          count: 2,
          after: 'birds',
          showSource: false,
        },
      },
      swap: { first: 'split:ai', second: 'split:food', active: true },
    });
    const base = buildDeckLayout(columns, { ...layout, swap: undefined });
    const swapped = buildDeckLayout(columns, layout);
    const aiSlots = base.filter(
      (slot) => slot.kind === 'split' && slot.uuid === 'ai',
    );
    const foodSlots = base.filter(
      (slot) => slot.kind === 'split' && slot.uuid === 'food',
    );
    expect(swapped).toEqual([
      ...base.slice(0, 2),
      ...foodSlots,
      ...base.slice(5, 9),
      ...aiSlots,
      ...base.slice(11),
    ]);
    expect(
      deckSwapTargets(columns, layout).map((target) => target.key),
    ).toContain('split:ai');
    expect(
      deckSwapTargets(columns, layout).map((target) => target.key),
    ).not.toContain('column:ai');
    expect(
      buildDeckLayout(columns, {
        ...layout,
        swap: { first: 'split:ai', second: 'split:food', active: false },
      }),
    ).toEqual(base);
  });

  it('swaps a normal column with a split block anchored to that column and keeps group order', () => {
    const group = { top: 'compose', bottom: 'notifications', topPercent: 50 };
    const layout = normalizeDeckLayout(columns, {
      groups: [group],
      splits: { ai: { ...defaultSplit('ai'), after: 'home', count: 3 } },
      swap: { first: 'column:home', second: 'split:ai', active: true },
    });
    expect(buildDeckLayout(columns, layout).slice(0, 5)).toEqual([
      { kind: 'group', group },
      ...[0, 1, 2].map((index) => ({ kind: 'split', uuid: 'ai', index })),
      { kind: 'column', uuid: 'home' },
    ]);
    expect(layout.splits.ai?.after).toBe('home');
    expect(
      normalizeDeckLayout(
        columns.filter((column) => column.uuid !== 'home'),
        layout,
      ).swap,
    ).toBeUndefined();
    expect(
      normalizeDeckLayout(columns, {
        ...layout,
        swap: { first: 'split:ai', second: 'split:ai', active: true },
      }).swap,
    ).toBeUndefined();
    const withoutSplit = normalizeDeckLayout(columns, {
      ...layout,
      splits: {},
    });
    expect(withoutSplit.swap).toBeUndefined();
  });

  it('swaps an entire vertical group with the current route column', () => {
    const group = { top: 'compose', bottom: 'notifications', topPercent: 50 };
    const layout = normalizeDeckLayout(columns, {
      groups: [group],
      swap: { first: 'group:compose', second: 'route', active: true },
    });
    expect(buildDeckLayout(columns, layout)[0]).toEqual({ kind: 'route' });
    expect(buildDeckLayout(columns, layout).at(-1)).toEqual({
      kind: 'group',
      group,
    });
  });

  it('stacks the current route at a pinned column and keeps the group position when its rows are reversed', () => {
    const group = { top: 'route', bottom: 'home', topPercent: 40 };
    const layout = normalizeDeckLayout(columns, {
      groups: [group],
      routeAfter: 'column:home',
    });

    const slots = buildDeckLayout(columns, layout);
    expect(slots[1]).toEqual({ kind: 'group', group });
    expect(slots.some((slot) => slot.kind === 'route')).toBe(false);
    expect(deckRouteIndex(columns, layout)).toBe(1);
    expect(layout.routeAfter).toBe('column:home');

    const reversed = {
      top: 'home',
      bottom: 'route',
      topPercent: 60,
      anchor: 'home',
    };
    const reversedLayout = normalizeDeckLayout(columns, {
      ...layout,
      groups: [reversed],
    });
    expect(buildDeckLayout(columns, reversedLayout)[1]).toEqual({
      kind: 'group',
      group: reversed,
    });
    expect(deckRouteIndex(columns, reversedLayout)).toBe(2);

    const separated = normalizeDeckLayout(columns, { ...layout, groups: [] });
    expect(buildDeckLayout(columns, separated).slice(0, 4)).toEqual([
      { kind: 'column', uuid: 'compose' },
      { kind: 'column', uuid: 'home' },
      { kind: 'route' },
      { kind: 'column', uuid: 'notifications' },
    ]);
  });

  it('moves and swaps a group containing the route as one unit without inserting the route into the pinned columns', () => {
    const group = { top: 'route', bottom: 'home', topPercent: 50 };
    const layout = normalizeDeckLayout(columns, {
      groups: [group],
      swap: { first: 'column:birds', second: 'route', active: true },
    });
    expect(moveDeckColumn(columns, layout, 'home', 1).slice(0, 4)).toEqual([
      'compose',
      'notifications',
      'home',
      'ai',
    ]);
    expect(moveDeckColumn(columns, layout, 'route', 1)).toEqual(
      moveDeckColumn(columns, layout, 'home', 1),
    );
    expect(
      deckSwapTargets(columns, layout).find(({ key }) => key === 'route')?.slot,
    ).toEqual({ kind: 'group', group });
    expect(buildDeckLayout(columns, layout)[1]).toEqual({
      kind: 'column',
      uuid: 'birds',
    });
    expect(buildDeckLayout(columns, layout)[5]).toEqual({
      kind: 'group',
      group,
    });
    expect(moveDeckRoute(columns, layout, -1)).toBe(layout);
  });

  it('keeps only one route group and restores the standalone route if its pinned partner is removed', () => {
    const group = { top: 'home', bottom: 'route', topPercent: 50 };
    const layout = normalizeDeckLayout(columns, {
      groups: [group, { top: 'food', bottom: 'route', topPercent: 50 }],
      routeAfter: 'column:notifications',
    });
    expect(layout.groups).toEqual([group]);
    const remaining = columns.filter(({ uuid }) => uuid !== 'home');
    const updated = normalizeDeckLayout(remaining, layout);
    expect(updated.groups).toEqual([]);
    expect(buildDeckLayout(remaining, updated).slice(0, 4)).toEqual([
      { kind: 'column', uuid: 'compose' },
      { kind: 'column', uuid: 'notifications' },
      { kind: 'route' },
      { kind: 'column', uuid: 'ai' },
    ]);
  });

  it('moves the route past an entire split or stacked group and remembers its position', () => {
    const selected = columns.slice(0, 6);
    const group = { top: 'food', bottom: 'birds', topPercent: 50 };
    const initial = normalizeDeckLayout(selected, {
      groups: [group],
      splits: {
        ai: {
          ...defaultSplit('ai'),
          after: 'home',
          count: 3,
          showSource: false,
        },
      },
    });
    const targets = (layout: typeof initial) =>
      deckSwapTargets(selected, layout).map(({ key }) => key);
    const left = moveDeckRoute(selected, initial, -1);
    expect(targets(left)).toEqual([
      'column:compose',
      'column:home',
      'split:ai',
      'column:notifications',
      'route',
      'group:food',
    ]);
    const pastGroup = moveDeckRoute(selected, left, -1);
    const pastSplit = moveDeckRoute(selected, pastGroup, -1);
    expect(targets(normalizeDeckLayout(selected, pastSplit))).toEqual([
      'column:compose',
      'column:home',
      'route',
      'split:ai',
      'column:notifications',
      'group:food',
    ]);
    expect(moveDeckRoute(selected, initial, 1)).toBe(initial);
    expect(moveDeckRoute(selected, pastSplit, 1)).toEqual(pastGroup);
  });

  it('moves a route while its temporary swap remains active', () => {
    const initial = normalizeDeckLayout(columns, {
      swap: { first: 'column:home', second: 'route', active: true },
    });
    const moved = moveDeckRoute(columns, initial, 1);
    expect(moved.swap?.active).toBe(true);
    expect(
      buildDeckLayout(columns, normalizeDeckLayout(columns, moved)).slice(0, 4),
    ).toEqual([
      { kind: 'column', uuid: 'compose' },
      { kind: 'column', uuid: 'notifications' },
      { kind: 'route' },
      { kind: 'column', uuid: 'ai' },
    ]);
    expect(
      buildDeckLayout(columns, {
        ...moved,
        swap: { first: 'column:home', second: 'route', active: false },
      }).at(-1),
    ).toEqual({ kind: 'route' });
  });

  it('distributes posts by position, preserves gap cursors and shows other markers once', () => {
    const items = ['10', 'suggestions', '9', '8', null, '7', '6'];
    const classify = (item: string | null) =>
      item === null ? 'gap' : item === 'suggestions' ? 'other' : 'post';
    expect(partitionTimelineEntries(items, 3, 0, classify)).toEqual([
      { id: '10', index: 0 },
      { id: 'suggestions', index: 1 },
      { id: null, index: 4 },
      { id: '7', index: 5 },
    ]);
    expect(partitionTimelineEntries(items, 3, 1, classify)).toEqual([
      { id: '9', index: 2 },
      { id: null, index: 4 },
      { id: '6', index: 6 },
    ]);
    expect(partitionTimelineEntries(items, 3, 2, classify)).toEqual([
      { id: '8', index: 3 },
      { id: null, index: 4 },
    ]);
  });
});
