import { describe, expect, it } from 'vitest';

import {
  buildDeckLayout,
  deckRouteIndex,
  defaultSplit,
  moveDeckColumn,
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
