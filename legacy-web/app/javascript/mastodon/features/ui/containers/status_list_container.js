import { createSelector } from '@reduxjs/toolkit';
import { Map as ImmutableMap, List as ImmutableList } from 'immutable';
import { connect } from 'react-redux';

import { debounce } from 'lodash';

import { scrollTopTimeline, loadPending } from '@/mastodon/actions/timelines';
import { isNonStatusId } from '@/mastodon/actions/timelines_typed';
import StatusList from '@/mastodon/components/status_list';
import { matchesPrivateBlueskyColumnTags, mergePrivateBlueskyTimeline, selectedPrivateBlueskySources } from '../util/private_bluesky';
import { me } from '@/mastodon/initial_state';

const makeGetStatusIds = (pending = false) => createSelector([
  (state, { type }) => state.getIn(['settings', type], ImmutableMap()),
  (state, { type, maxItems }) => {
    const items = state.getIn(['timelines', type, pending ? 'pendingItems' : 'items'], ImmutableList());

    if (maxItems) {
      return items.take(maxItems);
    }

    return items;
  },
  (state)           => state.get('statuses'),
], (columnSettings, statusIds, statuses) => {
  return statusIds.filter(id => {
    if (isNonStatusId(id)) return true;

    const statusForId = statuses.get(id);

    if (statusForId.get('account') === me) return true;

    if (columnSettings.getIn(['shows', 'reblog']) === false && statusForId.get('reblog') !== null) {
      return false;
    }

    if (columnSettings.getIn(['shows', 'reply']) === false && statusForId.get('in_reply_to_id') !== null && statusForId.get('in_reply_to_account_id') !== me) {
      return false;
    }

    if (columnSettings.getIn(['shows', 'quote']) === false && statusForId.get('quote') !== null) {
      return false;
    }

    return true;
  });
});

const makeMapStateToProps = () => {
  const getStatusIds = makeGetStatusIds();
  const getPendingStatusIds = makeGetStatusIds(true);

  /**
   * @param {import('mastodon/store').RootState} state
   * @param {Object} props
   * @param {string} props.timelineId
   * @param {boolean} [props.initialLoadingState]
   * @param {number} [props.maxItems]
   * @param {boolean} [props.includePrivateBluesky]
   * @param {string} [props.privateBlueskyTag]
   * @param {object} [props.privateBlueskyTagFilters]
   */
  const mapStateToProps = (state, { timelineId, initialLoadingState = true, maxItems, includePrivateBluesky, privateBlueskyTag, privateBlueskyTagFilters }) => {
    const nativeIds = getStatusIds(state, { type: timelineId, maxItems });
    const external = state.getIn(['status_lists', 'privateBluesky']);
    const selected = selectedPrivateBlueskySources(state);
    const externalIds = includePrivateBluesky ? external.get('items').filter(id => {
      const status = state.statuses.get(id);
      return selected.includes(status?.get('private_bluesky_did')) && matchesPrivateBlueskyColumnTags(status.get('private_bluesky_tags', ImmutableList(['AIイラスト'])), privateBlueskyTag, privateBlueskyTagFilters);
    }).toList() : ImmutableList();
    return {
      statusIds: includePrivateBluesky ? mergePrivateBlueskyTimeline(nativeIds, externalIds, state.statuses, state.getIn(['timelines', timelineId, 'mixedLiveIds'])) : nativeIds,
      lastId: state.getIn(['timelines', timelineId, 'items'])?.last(),
      isLoading: state.getIn(['timelines', timelineId, 'isLoading'], initialLoadingState) || !!(includePrivateBluesky && external.get('isLoading')),
      isPartial: state.getIn(['timelines', timelineId, 'isPartial'], false),
      hasMore: state.getIn(['timelines', timelineId, 'hasMore']) || !!(includePrivateBluesky && external.get('next')),
      numPending: getPendingStatusIds(state, { type: timelineId }).size,
    };
  };

  return mapStateToProps;
};

const mapDispatchToProps = (dispatch, { timelineId }) => ({

  onScrollToTop: debounce((retainItems = false) => {
    dispatch(scrollTopTimeline(timelineId, true, retainItems));
  }, 100),

  onScroll: debounce((retainItems = false) => {
    dispatch(scrollTopTimeline(timelineId, false, retainItems));
  }, 100),

  onLoadPending: () => dispatch(loadPending(timelineId)),

});

export default connect(makeMapStateToProps, mapDispatchToProps)(StatusList);
