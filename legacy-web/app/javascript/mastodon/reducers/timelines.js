import { Map as ImmutableMap, List as ImmutableList, OrderedSet as ImmutableOrderedSet, fromJS } from 'immutable';


import {
  blockAccountSuccess,
  muteAccountSuccess,
  unfollowAccountSuccess
} from '../actions/accounts';
import { PRIVATE_BLUESKY_FETCH_SUCCESS } from '../actions/private_bluesky';
import {
  TIMELINE_UPDATE,
  TIMELINE_CLEAR,
  TIMELINE_EXPAND_SUCCESS,
  TIMELINE_EXPAND_REQUEST,
  TIMELINE_EXPAND_FAIL,
  TIMELINE_SCROLL_TOP,
  TIMELINE_CONNECT,
  TIMELINE_LOAD_PENDING,
  TIMELINE_MARK_AS_PARTIAL,
  TIMELINE_INSERT,
  TIMELINE_GAP,
  disconnectTimeline,
} from '../actions/timelines';
import {
  timelineDelete,
  timelineDeleteStatus,
  isTimelineKeyPinned,
  isNonStatusId,
} from '../actions/timelines_typed';
import { compareId } from '../compare_id';
import { expandedHashtagTimeline } from '../hashtag_timeline';
import { privateBlueskyPostId } from '../features/ui/util/private_bluesky';

/** @type {ImmutableMap<string, typeof initialTimeline>} */
const initialState = ImmutableMap();

const initialTimeline = ImmutableMap({
  unread: 0,
  unreadIds: ImmutableOrderedSet(),
  online: false,
  top: true,
  retainItems: false,
  isLoading: false,
  hasMore: true,
  /** @type {ImmutableList<string>} */
  pendingItems: ImmutableList(),
  /** @type {ImmutableList<string>} */
  items: ImmutableList(),
});

const isMixedHashtagTimeline = timeline => {
  const key = `hashtag:${expandedHashtagTimeline.tag.toLowerCase()}`;
  const name = timeline.toLowerCase();
  return name === key || name.startsWith(`${key}:private:`);
};

// Track the order in which live updates from both services become visible.
const prependMixedLiveIds = (map, ids) => {
  if (ids.isEmpty()) return map;

  const visible = map.get('items').toSet();
  const previous = map.get('mixedLiveIds', ImmutableOrderedSet()).filter(id => privateBlueskyPostId(id) || visible.has(id));
  return map.set('mixedLiveIds', ImmutableOrderedSet(ids).subtract(previous).union(previous));
};

const recordRecentNativeItems = (previous, current, timeline) => {
  const oldItems = previous.getIn([timeline, 'items'], ImmutableList());
  const firstId = oldItems.find(id => !isNonStatusId(id));
  return current.update(timeline, map => {
    const ids = map.get('items').filter(id => !isNonStatusId(id))
      .takeWhile(id => !firstId || compareId(id, firstId) > 0)
      .filterNot(id => oldItems.includes(id));
    const oldPending = previous.getIn([timeline, 'pendingItems'], ImmutableList());
    const pending = map.get('pendingItems').filter(id => !isNonStatusId(id) && !oldPending.includes(id) && !oldItems.includes(id));
    const visibleUnread = firstId && (!map.get('top') || map.get('retainItems')) ? ids.filterNot(id => oldPending.includes(id)) : ImmutableList();
    const newUnread = pending.concat(visibleUnread);
    const updated = newUnread.isEmpty() ? map : map
      .update('unread', unread => unread + newUnread.size)
      .update('unreadIds', ImmutableOrderedSet(), unreadIds => unreadIds.union(newUnread));
    return isMixedHashtagTimeline(timeline) ? prependMixedLiveIds(updated, ids) : updated;
  });
};


const expandNormalizedTimeline = (state, timeline, statuses, next, isPartial, isLoadingRecent, usePendingItems) => {
  // This method is pretty tricky because:
  // - existing items in the timeline might be out of order
  // - the existing timeline may have gaps, most often explicitly noted with a `null` item
  // - ideally, we don't want it to reorder existing items of the timeline
  // - `statuses` may include items that are already included in the timeline
  // - this function can be called either to fill in a gap, or load newer items

  return state.update(timeline, initialTimeline, map => map.withMutations(mMap => {
    mMap.set('isLoading', false);
    mMap.set('isPartial', isPartial);

    if (!next && !isLoadingRecent) mMap.set('hasMore', false);

    if (isTimelineKeyPinned(timeline)) {
      mMap.set('items', statuses.map(status => status.get('id')));
    } else if (!statuses.isEmpty()) {
      usePendingItems = isLoadingRecent && (usePendingItems || !mMap.get('pendingItems').isEmpty());

      mMap.update(usePendingItems ? 'pendingItems' : 'items', ImmutableList(), oldIds => {
        const newIds = statuses.map(status => status.get('id'));

        // Now this gets tricky, as we don't necessarily know for sure where the gap to fill is
        // and some items in the timeline may not be properly ordered.

        // However, we know that `newIds.last()` is the oldest item that was requested and that
        // there is no “hole” between `newIds.last()` and `newIds.first()`.

        // First, find the furthest (if properly sorted, oldest) item in the timeline that is
        // newer than the oldest fetched one, as it's most likely that it delimits the gap.
        // Start the gap *after* that item.
        const lastIndex = oldIds.findLastIndex(id => !isNonStatusId(id) && compareId(id, newIds.last()) >= 0) + 1;

        // Then, try to find the furthest (if properly sorted, oldest) item in the timeline that
        // is newer than the most recent fetched one, as it delimits a section comprised of only
        // items older or within `newIds` (or that were deleted from the server, so should be removed
        // anyway).
        // Stop the gap *after* that item.
        const firstIndex = oldIds.take(lastIndex).findLastIndex(id => !isNonStatusId(id) && compareId(id, newIds.first()) > 0) + 1;

        let insertedIds = ImmutableOrderedSet(newIds).withMutations(insertedIds => {
          // It is possible, though unlikely, that the slice we are replacing contains items older
          // than the elements we got from the API. Get them and add them back at the back of the
          // slice.
          const olderIds = oldIds.slice(firstIndex, lastIndex).filter(id => !isNonStatusId(id) && compareId(id, newIds.last()) < 0);
          insertedIds.union(olderIds);

          // Make sure we aren't inserting duplicates
          insertedIds.subtract(oldIds.take(firstIndex), oldIds.skip(lastIndex));
        }).toList();

        // Finally, insert a gap marker if the data is marked as partial by the server
        if (isPartial && (firstIndex === 0 || oldIds.get(firstIndex - 1) !== TIMELINE_GAP)) {
          insertedIds = insertedIds.unshift(TIMELINE_GAP);
        }

        return oldIds.take(firstIndex).concat(
          insertedIds,
          oldIds.skip(lastIndex),
        );
      });
    }
  }));
};

const updateTimeline = (state, timeline, status, usePendingItems) => {
  const top = state.getIn([timeline, 'top']);
  const retainItems = state.getIn([timeline, 'retainItems']);

  if (usePendingItems || !state.getIn([timeline, 'pendingItems']).isEmpty()) {
    if (state.getIn([timeline, 'pendingItems'], ImmutableList()).includes(status.get('id')) || state.getIn([timeline, 'items'], ImmutableList()).includes(status.get('id'))) {
      return state;
    }

    return state.update(timeline, initialTimeline, map => map
      .update('pendingItems', list => list.unshift(status.get('id')))
      .update('unread', unread => unread + 1)
      .update('unreadIds', ImmutableOrderedSet(), ids => ids.add(status.get('id'))));
  }

  const ids        = state.getIn([timeline, 'items'], ImmutableList());
  const includesId = ids.includes(status.get('id'));
  const unread     = state.getIn([timeline, 'unread'], 0);

  if (includesId) {
    return state;
  }

  const expandedHashtagKey = `hashtag:${expandedHashtagTimeline.tag}`;
  const isExpandedHashtag = timeline === expandedHashtagKey || timeline === `${expandedHashtagKey}:local` || timeline.startsWith(`${expandedHashtagKey}:private:`) || timeline.startsWith(`${expandedHashtagKey}:local:private:`);
  const retentionLimit = isExpandedHashtag ? expandedHashtagTimeline.retentionLimit : 40;
  const retainedAfterTrim = isExpandedHashtag ? expandedHashtagTimeline.retainedAfterTrim : 20;
  const retainedIds = top && !retainItems && ids.size > retentionLimit ? ids.take(retainedAfterTrim) : ids;

  return state.update(timeline, initialTimeline, map => map.withMutations(mMap => {
    if (!top || retainItems) {
      mMap.set('unread', unread + 1);
      mMap.update('unreadIds', ImmutableOrderedSet(), ids => ids.add(status.get('id')));
    }
    mMap.set('items', retainedIds.unshift(status.get('id')));
    if (isMixedHashtagTimeline(timeline)) prependMixedLiveIds(mMap, ImmutableList([status.get('id')]));
  }));
};

const deleteStatus = (state, id, references, exclude_account = null) => {
  state.keySeq().forEach(timeline => {
    if (exclude_account === null || (timeline !== `account:${exclude_account}` && !timeline.startsWith(`account:${exclude_account}:`))) {
      const helper = list => list.filterNot(item => item === id);
      state = state.updateIn([timeline, 'items'], helper).updateIn([timeline, 'pendingItems'], helper);
    }
  });

  // Remove reblogs of deleted status
  references.forEach(ref => {
    state = deleteStatus(state, ref, [], exclude_account);
  });

  return state;
};

const deleteStatusFromTimeline = (state, statusId, timelineKey) => {
  const helper = list => list.filterNot((status) => status === statusId);
  return state.updateIn([timelineKey, 'items'], helper).updateIn([timelineKey, 'pendingItems'], helper);
}

const clearTimeline = (state, timeline) => {
  return state.set(timeline, initialTimeline);
};

const filterTimelines = (state, relationship, statuses) => {
  let references;

  statuses.forEach(status => {
    if (status.get('account') !== relationship.id) {
      return;
    }

    references = statuses.filter(item => item.get('reblog') === status.get('id')).map(item => item.get('id')).valueSeq().toJSON();
    state      = deleteStatus(state, status.get('id'), references, relationship.id);
  });

  return state;
};

const filterTimeline = (timeline, state, relationship, statuses) => {
  const helper = list => list.filterNot(statusId => statuses.getIn([statusId, 'account']) === relationship.id);
  return state.updateIn([timeline, 'items'], ImmutableList(), helper).updateIn([timeline, 'pendingItems'], ImmutableList(), helper);
};

const updateTop = (state, timeline, top, retainItems = false) => {
  return state.update(timeline, initialTimeline, map => map.withMutations(mMap => {
    if (top) {
      const pending = mMap.get('pendingItems').filterNot(isNonStatusId);
      mMap.set('unread', pending.size).set('unreadIds', pending.toOrderedSet()).delete('blueskyUnreadIds');
    }
    mMap.set('top', top).set('retainItems', retainItems);
  }));
};

const reconnectTimeline = (state, usePendingItems) => {
  if (state.get('online')) {
    return state;
  }

  return state.withMutations(mMap => {
    mMap.update(usePendingItems ? 'pendingItems' : 'items', items => items.first() ? items.unshift(TIMELINE_GAP) : items);
    mMap.set('online', true);
  });
};

/** @type {import('@reduxjs/toolkit').Reducer<typeof initialState>} */
export default function timelines(state = initialState, action) {
  switch(action.type) {
  case PRIVATE_BLUESKY_FETCH_SUCCESS:
    if (!action.arrivals?.length) return state;
    return state.map((map, timeline) => {
      if (!isMixedHashtagTimeline(timeline)) return map;
      const arrivals = ImmutableList(action.arrivals).filterNot(id => map.get('mixedLiveIds', ImmutableOrderedSet()).has(id));
      const updated = prependMixedLiveIds(map, arrivals);
      if (map.get('top') && !map.get('retainItems')) return updated;
      return updated.update('blueskyUnreadIds', ImmutableOrderedSet(), ids => ids.union(arrivals));
    });
  case TIMELINE_LOAD_PENDING:
    return state.update(action.timeline, initialTimeline, map => {
      const pending = map.get('pendingItems');
      let updated = map.update('items', list => pending.concat(list.take(40))).set('pendingItems', ImmutableList()).set('unread', 0);
      if (map.get('top') && !map.get('retainItems')) updated = updated.set('unreadIds', ImmutableOrderedSet());
      return isMixedHashtagTimeline(action.timeline) ? prependMixedLiveIds(updated, pending.filterNot(isNonStatusId)) : updated;
    });
  case TIMELINE_EXPAND_REQUEST:
    return state.update(action.timeline, initialTimeline, map => map.set('isLoading', true));
  case TIMELINE_EXPAND_FAIL:
    return state.update(action.timeline, initialTimeline, map => map.set('isLoading', false));
  case TIMELINE_EXPAND_SUCCESS: {
    const updated = expandNormalizedTimeline(state, action.timeline, fromJS(action.statuses), action.next, action.partial, action.isLoadingRecent, action.usePendingItems);
    return action.isLoadingRecent || action.refreshLatest ? recordRecentNativeItems(state, updated, action.timeline) : updated;
  }
  case TIMELINE_UPDATE:
    return updateTimeline(state, action.timeline, fromJS(action.status), action.usePendingItems);
  case TIMELINE_CLEAR:
    return clearTimeline(state, action.timeline);
  case TIMELINE_SCROLL_TOP:
    return updateTop(state, action.timeline, action.top, action.retainItems);
  case TIMELINE_CONNECT:
    return state.update(action.timeline, initialTimeline, map => reconnectTimeline(map, action.usePendingItems));
  case TIMELINE_MARK_AS_PARTIAL:
    return state.update(
      action.timeline,
      initialTimeline,
      map => {
        const cleared = map.set('isPartial', true).set('items', ImmutableList()).set('pendingItems', ImmutableList()).set('unread', 0).set('unreadIds', ImmutableOrderedSet()).delete('blueskyUnreadIds');
        return map.has('mixedLiveIds') ? cleared.update('mixedLiveIds', ids => ids.filter(privateBlueskyPostId)) : cleared;
      },
    );
  case TIMELINE_INSERT:
    return state.update(
      action.timeline,
      initialTimeline,
      map => map.update('items', ImmutableList(), list => {
        if (!list.includes(action.key)) {
          return list.insert(action.index, action.key);
        }

        return list;
      })
    );
  default:
    if (timelineDelete.match(action)) {
      return deleteStatus(state, action.payload.statusId, action.payload.references, action.payload.reblogOf);
    } else if (timelineDeleteStatus.match(action)) {
      return deleteStatusFromTimeline(state, action.payload.statusId, action.payload.timelineKey);
    } else if (blockAccountSuccess.match(action) || muteAccountSuccess.match(action)) {
      return filterTimelines(state, action.payload.relationship, action.payload.statuses);
    } else if (unfollowAccountSuccess.match(action)) {
      return filterTimeline('home', state, action.payload.relationship, action.payload.statuses);
    } else if (disconnectTimeline.match(action)) {
      return state.update(
        action.payload.timeline,
        initialTimeline,
        (map) => map.set('online', false).update(
          action.payload.usePendingItems
            ? 'pendingItems'
            : 'items',
          items => items.first()
            ? items.unshift(TIMELINE_GAP)
            : items
        ),
      );
    }

    return state;
  }
}
