import { describe, expect, it } from 'vitest';

import {
  canShuffleTimeline,
  reconcileTimelineShuffle,
  readStableSplitAssignments,
  saveStableSplitAssignments,
  shuffledTimelineEntries,
  shuffleTimeline,
} from '../timeline_shuffle';

const TIMELINE_GAP = null;
const TIMELINE_SUGGESTIONS = 'inline-follow-suggestions';
const classify = (id: string | null) =>
  id === TIMELINE_GAP ? 'gap' : id === TIMELINE_SUGGESTIONS ? 'other' : 'post';

const makeTimeline = (items: (string | null)[], count = 1) =>
  reconcileTimelineShuffle(null, { key: 'timeline', count, items, classify });

const posts = ['9', '8', '7', '6', '5', '4', '3', '2', '1'];

describe('timeline shuffle', () => {
  it('changes the order on each click while retaining every post in a single column', () => {
    const initial = makeTimeline(posts);
    expect(canShuffleTimeline(initial)).toBe(true);
    const shuffled = shuffleTimeline(initial, 123);
    const again = shuffleTimeline(shuffled, 123);
    const firstOrder = shuffled.lanes?.[0];
    expect(firstOrder).not.toEqual(posts);
    expect(again.lanes?.[0]).not.toEqual(firstOrder);
    expect(new Set(again.lanes?.[0])).toEqual(new Set(posts));
    expect(initial.items).toEqual(posts);
  });

  it('shuffles the whole split group exactly once per post and keeps the counts balanced', () => {
    const shuffled = shuffleTimeline(makeTimeline(posts, 3), 456);
    expect(shuffled.lanes?.map((lane) => lane.length)).toEqual([3, 3, 3]);
    expect(new Set(shuffled.lanes?.flat())).toEqual(new Set(posts));
    const visible = [0, 1, 2].flatMap(
      (lane) => shuffledTimelineEntries(shuffled, lane) ?? [],
    );
    expect(visible.map((entry) => entry.id)).toEqual(shuffled.lanes?.flat());
    expect(visible).toHaveLength(posts.length);
  });

  it('prepends new posts and appends older posts without moving existing posts between split views', () => {
    const shuffled = shuffleTimeline(makeTimeline(posts, 3), 456);
    const next = reconcileTimelineShuffle(shuffled, {
      key: 'timeline',
      classify,
      count: 3,
      items: ['12', '11', '10', ...posts, '0'],
    });
    expect(next.lanes?.[0]).toEqual([
      '12',
      ...(shuffled.lanes?.[0] ?? []),
      '0',
    ]);
    expect(next.lanes?.[1]).toEqual(['11', ...(shuffled.lanes?.[1] ?? [])]);
    expect(next.lanes?.[2]).toEqual(['10', ...(shuffled.lanes?.[2] ?? [])]);
    const deleted = reconcileTimelineShuffle(next, {
      key: 'timeline',
      classify,
      count: 3,
      items: next.items.filter((id) => id !== '5'),
    });
    expect(deleted.lanes).toEqual(
      next.lanes?.map((lane) => lane.filter((id) => id !== '5')),
    );
    expect(
      reconcileTimelineShuffle(deleted, {
        key: 'timeline',
        classify,
        count: 3,
        items: [...deleted.items],
      }),
    ).toBe(deleted);
  });

  it('keeps chronological cursors and special entries outside the shuffle', () => {
    const items = [
      '9',
      TIMELINE_SUGGESTIONS,
      '8',
      TIMELINE_GAP,
      '7',
      '6',
      '5',
      '4',
    ];
    const shuffled = shuffleTimeline(makeTimeline(items, 3), 987);
    const entries = [0, 1, 2].map(
      (lane) => shuffledTimelineEntries(shuffled, lane) ?? [],
    );
    for (const lane of entries) {
      expect(lane.filter((entry) => entry.id === TIMELINE_GAP)).toEqual([
        { id: TIMELINE_GAP, index: 3 },
      ]);
      for (const entry of lane) expect(items[entry.index]).toBe(entry.id);
    }
    expect(
      entries.flat().filter((entry) => entry.id === TIMELINE_SUGGESTIONS),
    ).toEqual([{ id: TIMELINE_SUGGESTIONS, index: 1 }]);
    expect(
      entries
        .flat()
        .filter(
          (entry) =>
            entry.id !== TIMELINE_GAP && entry.id !== TIMELINE_SUGGESTIONS,
        ),
    ).toHaveLength(6);
  });

  it('keeps chronological split membership stable on arrival and after a reload', () => {
    const initial = reconcileTimelineShuffle(null, {
      key: 'timeline',
      count: 3,
      items: posts,
      classify,
      stableSplitKey: 'stable-test',
    });
    const next = reconcileTimelineShuffle(initial, {
      ...initial,
      items: ['11', '10', ...posts],
    });
    expect(next.lanes).toEqual([
      ['11', '9', '6', '3'],
      ['10', '8', '5', '2'],
      ['7', '4', '1'],
    ]);
    saveStableSplitAssignments(next);
    const restored = reconcileTimelineShuffle(null, {
      key: 'timeline',
      count: 3,
      items: ['12', '11', '10', '9', '8', '7'],
      classify,
      stableSplitKey: 'stable-test',
      restoredAssignments: readStableSplitAssignments('stable-test'),
    });
    const older = reconcileTimelineShuffle(restored, {
      ...restored,
      items: ['12', '11', '10', ...posts],
    });
    expect(older.lanes).toEqual([
      ['11', '9', '6', '3'],
      ['10', '8', '5', '2'],
      ['12', '7', '4', '1'],
    ]);
    sessionStorage.removeItem('mastodon:deck-split:stable-test');
  });

  it('starts in chronological order when the timeline or split count changes', () => {
    const shuffled = shuffleTimeline(makeTimeline(posts, 3), 111);
    expect(
      reconcileTimelineShuffle(shuffled, {
        key: 'another',
        classify,
        count: 3,
        items: posts,
      }).lanes,
    ).toBeNull();
    expect(
      reconcileTimelineShuffle(shuffled, {
        key: 'timeline',
        classify,
        count: 2,
        items: posts,
      }).lanes,
    ).toBeNull();
    expect(canShuffleTimeline(makeTimeline(['1']))).toBe(false);
  });
});
