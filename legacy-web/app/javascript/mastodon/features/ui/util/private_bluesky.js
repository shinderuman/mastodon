import { List as ImmutableList } from 'immutable';
import { privateBlueskySources } from 'mastodon/initial_state';
import { compareId } from 'mastodon/compare_id';

/** @param {import('mastodon/store').RootState} state
 *  @returns {typeof privateBlueskySources}
 */
export const selectPrivateBlueskySources = state => state.getIn(['status_lists', 'privateBluesky', 'sources'], privateBlueskySources);

/** @param {import('mastodon/store').RootState} state */
export const selectPrivateBlueskyEnabled = state => state.getIn(['settings', 'privateBlueskyEnabled'], privateBlueskySources.length > 0) === true;

/** @param {import('mastodon/store').RootState} state */
export const selectPrivateBlueskyDiscoveryEnabled = state => state.getIn(['settings', 'privateBlueskyDiscoveryEnabled'], false) === true;

/** @param {import('mastodon/store').RootState} state */
export const selectPrivateBlueskyDiscoveryTag = state => {
  const tag = state.getIn(['settings', 'privateBlueskyDiscoveryTag']);
  return typeof tag === 'string' && tag.trim() ? tag : 'AIイラスト';
};

/** @param {import('mastodon/store').RootState} state
 *  @returns {import('immutable').List<string>}
 */
export const selectedPrivateBlueskySources = state => ImmutableList(selectPrivateBlueskySources(state).map(source => source.did));

export const privateBlueskyPostId = id => typeof id === 'string' && /^private-bluesky-\d+$/.test(id);

export const privateBlueskyNumericId = id => id.slice('private-bluesky-'.length);

const normalizedTag = value => (typeof value === 'string' ? value : value?.value ?? '').normalize('NFKC').trim().replace(/^#/, '').toLowerCase();

export function matchesPrivateBlueskyColumnTags(postTags, primaryTag, filters) {
  const tags = new Set(postTags.map(normalizedTag));
  const any = [primaryTag, ...(filters?.any ?? [])].map(normalizedTag);
  return any.some(tag => tags.has(tag)) &&
    (filters?.all ?? []).every(tag => tags.has(normalizedTag(tag))) &&
    (filters?.none ?? []).every(tag => !tags.has(normalizedTag(tag)));
}

export function isPrivateBlueskyPostVisible(status, selected, tag, filters) {
  return !!status && selected.includes(status.get('private_bluesky_did')) && matchesPrivateBlueskyColumnTags(status.get('private_bluesky_tags', ImmutableList(['AIイラスト'])), tag, filters);
}

export function countUnreadPrivateBluesky(state, timelineId, tag, filters) {
  const unread = state.getIn(['timelines', timelineId, 'blueskyUnreadIds']);
  if (!unread?.size) return 0;
  const selected = selectedPrivateBlueskySources(state);
  const visible = state.getIn(['status_lists', 'privateBluesky', 'items']);
  return unread.count(id => visible?.has(id) && isPrivateBlueskyPostVisible(state.getIn(['statuses', id]), selected, tag, filters));
}

export const hasUnreadPrivateBluesky = (state, timelineId, tag, filters) => countUnreadPrivateBluesky(state, timelineId, tag, filters) > 0;

export function mergePrivateBlueskyTimeline(nativeIds, externalIds, statuses, liveIds = ImmutableList()) {
  // Mastodon orders its server timeline by Snowflake ID, whose high bits are the
  // timestamp assigned when delivering the status (or its original timestamp for backfills).
  const date = id => privateBlueskyPostId(id)
    ? Date.parse(statuses.getIn([id, 'private_bluesky_received_at'], statuses.getIn([id, 'created_at']))) || 0
    : Number(BigInt(id) >> BigInt(16));
  const visible = nativeIds.concat(externalIds).toSet();
  const live = liveIds.filter(id => visible.has(id) && statuses.has(id)).toList();
  const liveSet = live.toSet();
  const pending = externalIds.filter(id => statuses.has(id) && !liveSet.has(id)).sort((first, second) => date(second) - date(first) || compareId(privateBlueskyNumericId(second), privateBlueskyNumericId(first))).toArray();
  const merged = [];
  let index = 0;

  // Keep existing Mastodon entries and gap markers in their original order.
  nativeIds.filterNot(id => liveSet.has(id)).forEach(id => {
    if (id !== null && statuses.has(id)) {
      while (index < pending.length && date(pending[index]) >= date(id)) {
        merged.push(pending[index++]);
      }
    }
    merged.push(id);
  });

  return live.concat(merged, pending.slice(index));
}
