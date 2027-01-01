import { List as ImmutableList, OrderedSet as ImmutableOrderedSet, fromJS } from 'immutable';

import { PRIVATE_BLUESKY_FETCH_SUCCESS } from '../../../../actions/private_bluesky';
import { TIMELINE_EXPAND_SUCCESS, TIMELINE_UPDATE, TIMELINE_LOAD_PENDING, TIMELINE_SCROLL_TOP } from '../../../../actions/timelines';
import timelines from '../../../../reducers/timelines';
import { countUnreadPrivateBluesky, hasUnreadPrivateBluesky, matchesPrivateBlueskyColumnTags, mergePrivateBlueskyTimeline, privateBlueskyPostId } from '../private_bluesky';

const snowflake = time => String(BigInt(Date.parse(time)) << BigInt(16));

describe('private Bluesky timeline', () => {
  it('applies the same configured inclusion, required, and exclusion tags as the hashtag column', () => {
    const filters = { any: [{ value: 'AI絵' }], all: [{ value: 'イラスト' }], none: [{ value: 'cats' }] };
    expect(matchesPrivateBlueskyColumnTags(['AI絵', 'イラスト'], 'StabilityAI', filters)).toBe(true);
    expect(matchesPrivateBlueskyColumnTags(['StabilityAI', 'イラスト'], 'StabilityAI', filters)).toBe(true);
    expect(matchesPrivateBlueskyColumnTags(['AI絵', 'イラスト', 'CATS'], 'StabilityAI', filters)).toBe(false);
    expect(matchesPrivateBlueskyColumnTags(['AI絵'], 'StabilityAI', filters)).toBe(false);
    expect(matchesPrivateBlueskyColumnTags(['AIイラスト', 'イラスト'], 'StabilityAI', filters)).toBe(false);
  });
  it('uses the server timeline timestamp on reload while retaining native IDs and gap markers', () => {
    const newest = snowflake('2026-12-28T12:00:00Z');
    const middle = snowflake('2026-12-28T11:00:00Z');
    const oldest = snowflake('2026-12-28T10:00:00Z');
    const statuses = fromJS({
      [newest]: { created_at: '2026-12-28T08:00:00Z' },
      [middle]: { created_at: '2026-12-28T11:00:00Z' },
      [oldest]: { created_at: '2026-12-28T10:00:00Z' },
      'private-bluesky-1': { created_at: '2026-12-28T09:00:00Z', private_bluesky_received_at: '2026-12-28T12:30:00Z' },
      'private-bluesky-2': { created_at: '2026-12-28T11:15:00Z' },
      'private-bluesky-3': { created_at: '2026-12-28T09:30:00Z' },
    });
    const native = ImmutableList([newest, null, middle, oldest]);
    const external = ImmutableList(['private-bluesky-3', 'private-bluesky-1', 'private-bluesky-2']);
    expect(mergePrivateBlueskyTimeline(native, external, statuses).toArray()).toEqual(['private-bluesky-1', newest, null, 'private-bluesky-2', middle, oldest, 'private-bluesky-3']);
    expect(privateBlueskyPostId('private-bluesky-1')).toBe(true);
    expect(privateBlueskyPostId(newest)).toBe(false);
  });

  it('marks new Bluesky posts unread only when retained away from the top, and filters out invisible posts', () => {
    const timeline = 'hashtag:StabilityAI';
    const native = snowflake('2026-12-28T12:00:00Z');
    const visible = 'private-bluesky-11';
    const filtered = 'private-bluesky-12';
    const removed = 'private-bluesky-13';
    const allIds = [visible, filtered, removed];
    let state = timelines(undefined, { type: TIMELINE_EXPAND_SUCCESS, timeline, statuses: [{ id: native }] });
    state = timelines(state, { type: TIMELINE_SCROLL_TOP, timeline, top: false });
    state = timelines(state, { type: PRIVATE_BLUESKY_FETCH_SUCCESS, arrivals: allIds });
    const root = fromJS({
      status_lists: { privateBluesky: {} },
      statuses: {
        [visible]: { private_bluesky_did: 'chosen', private_bluesky_tags: ['StabilityAI'] },
        [filtered]: { private_bluesky_did: 'chosen', private_bluesky_tags: ['cats'] },
        [removed]: { private_bluesky_did: 'removed', private_bluesky_tags: ['StabilityAI'] },
      },
    }).setIn(['status_lists', 'privateBluesky', 'sources'], [{ did: 'chosen' }])
      .setIn(['status_lists', 'privateBluesky', 'items'], ImmutableOrderedSet([visible, filtered]));
    expect(hasUnreadPrivateBluesky(root.set('timelines', state), timeline, 'StabilityAI')).toBe(true);
    expect(countUnreadPrivateBluesky(root.set('timelines', state), timeline, 'StabilityAI')).toBe(1);
    expect(hasUnreadPrivateBluesky(root.set('timelines', state), timeline, 'StabilityAI', { none: [{ value: 'StabilityAI' }] })).toBe(false);
    state = timelines(state, { type: TIMELINE_SCROLL_TOP, timeline, top: true });
    expect(hasUnreadPrivateBluesky(root.set('timelines', state), timeline, 'StabilityAI')).toBe(false);
    state = timelines(state, { type: PRIVATE_BLUESKY_FETCH_SUCCESS, arrivals: ['private-bluesky-14'] });
    expect(state.getIn([timeline, 'blueskyUnreadIds'])).toBeUndefined();
    state = timelines(state, { type: TIMELINE_SCROLL_TOP, timeline, top: true, retainItems: true });
    state = timelines(state, { type: PRIVATE_BLUESKY_FETCH_SUCCESS, arrivals: ['private-bluesky-15'] });
    expect(state.getIn([timeline, 'blueskyUnreadIds']).toArray()).toEqual(['private-bluesky-15']);
  });

  it('marks newly received Fediverse posts from a refresh unread as well', () => {
    const timeline = 'hashtag:StabilityAI:private:column:11';
    const old = snowflake('2026-12-28T12:00:00Z');
    const fresh = snowflake('2026-12-28T12:01:00Z');
    let state = timelines(undefined, { type: TIMELINE_EXPAND_SUCCESS, timeline, statuses: [{ id: old }] });
    state = timelines(state, { type: TIMELINE_SCROLL_TOP, timeline, top: false });
    const refresh = { type: TIMELINE_EXPAND_SUCCESS, timeline, statuses: [{ id: fresh }, { id: old }], refreshLatest: true };
    state = timelines(state, refresh);
    expect(state.getIn([timeline, 'unread'])).toBe(1);
    expect(state.getIn([timeline, 'unreadIds']).toArray()).toEqual([fresh]);
    state = timelines(state, refresh);
    expect(state.getIn([timeline, 'unread'])).toBe(1);
    state = timelines(state, { type: TIMELINE_SCROLL_TOP, timeline, top: true });
    expect(state.getIn([timeline, 'unread'])).toBe(0);
    expect(state.getIn([timeline, 'unreadIds']).size).toBe(0);
  });

  it('prepends live arrivals from both services in the order they become visible', () => {
    const timeline = 'hashtag:StabilityAI';
    const initial = snowflake('2026-12-28T12:00:00Z');
    const later = snowflake('2026-12-28T12:05:00Z');
    const pending = snowflake('2026-12-28T12:06:00Z');
    const refreshed = snowflake('2026-12-28T12:07:00Z');
    const existing = 'private-bluesky-1';
    const external = 'private-bluesky-2';
    const statuses = fromJS({
      [initial]: {}, [later]: {}, [pending]: {}, [refreshed]: {},
      [existing]: { private_bluesky_received_at: '2026-12-28T11:00:00Z' },
      [external]: { created_at: '2026-12-28T09:00:00Z', private_bluesky_received_at: '2026-12-28T11:59:00Z' },
    });
    let state = timelines(undefined, { type: TIMELINE_EXPAND_SUCCESS, timeline, statuses: [{ id: initial }] });
    let externalIds = ImmutableList([existing]);
    const order = () => mergePrivateBlueskyTimeline(state.getIn([timeline, 'items']), externalIds, statuses, state.getIn([timeline, 'mixedLiveIds'])).toArray();
    expect(order()).toEqual([initial, existing]);

    externalIds = externalIds.unshift(external);
    state = timelines(state, { type: PRIVATE_BLUESKY_FETCH_SUCCESS, arrivals: [external] });
    expect(order()).toEqual([external, initial, existing]);
    state = timelines(state, { type: TIMELINE_UPDATE, timeline, status: { id: later } });
    expect(order()).toEqual([later, external, initial, existing]);
    state = timelines(state, { type: PRIVATE_BLUESKY_FETCH_SUCCESS, arrivals: [external] });
    expect(order()).toEqual([later, external, initial, existing]);

    state = timelines(state, { type: TIMELINE_UPDATE, timeline, status: { id: pending }, usePendingItems: true });
    expect(order()).toEqual([later, external, initial, existing]);
    state = timelines(state, { type: TIMELINE_LOAD_PENDING, timeline });
    expect(order()).toEqual([pending, later, external, initial, existing]);
    state = timelines(state, { type: TIMELINE_EXPAND_SUCCESS, timeline, statuses: [{ id: refreshed }, { id: pending }, { id: later }, { id: initial }], refreshLatest: true });
    expect(order()).toEqual([refreshed, pending, later, external, initial, existing]);
  });
});
