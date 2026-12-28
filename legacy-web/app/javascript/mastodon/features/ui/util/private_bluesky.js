import { List as ImmutableList } from 'immutable';
import { privateBlueskySources } from 'mastodon/initial_state';

const defaultSources = ImmutableList(privateBlueskySources.map(source => source.did));

/** @param {import('mastodon/store').RootState} state
 *  @returns {import('immutable').List<string>}
 */
export const selectedPrivateBlueskySources = state => state.getIn(['settings', 'privateBlueskySources'], defaultSources);

export const privateBlueskyPostId = id => typeof id === 'string' && /^private-bluesky-\d+$/.test(id);

export const privateBlueskyNumericId = id => id.slice('private-bluesky-'.length);

export function mergePrivateBlueskyTimeline(nativeIds, externalIds, statuses) {
  const date = id => Date.parse(statuses.getIn([id, 'created_at'])) || 0;
  const pending = externalIds.filter(id => statuses.has(id)).sort((first, second) => date(second) - date(first) || second.localeCompare(first)).toArray();
  const merged = [];
  let index = 0;

  // Keep existing Mastodon entries and gap markers in their original order.
  nativeIds.forEach(id => {
    if (id !== null && statuses.has(id)) {
      while (index < pending.length && date(pending[index]) >= date(id)) {
        merged.push(pending[index++]);
      }
    }
    merged.push(id);
  });

  return ImmutableList(merged.concat(pending.slice(index)));
}
