import api from 'mastodon/api';
import { privateBlueskyNumericId } from 'mastodon/features/ui/util/private_bluesky';

import { showAlertForError } from './alerts';
import { changeCompose, focusCompose } from './compose';
import { importFetchedStatus, importFetchedStatuses } from './importer';
import { favouriteSuccess, unfavouriteSuccess } from './interactions';

export const PRIVATE_BLUESKY_FETCH_REQUEST = 'PRIVATE_BLUESKY_FETCH_REQUEST';
export const PRIVATE_BLUESKY_FETCH_SUCCESS = 'PRIVATE_BLUESKY_FETCH_SUCCESS';
export const PRIVATE_BLUESKY_FETCH_FAIL = 'PRIVATE_BLUESKY_FETCH_FAIL';
export const PRIVATE_BLUESKY_SOURCES_UPDATE = 'PRIVATE_BLUESKY_SOURCES_UPDATE';
export const PRIVATE_BLUESKY_POST_VISIBILITY_UPDATE = 'PRIVATE_BLUESKY_POST_VISIBILITY_UPDATE';

export function sharePrivateBlueskyPost(id) {
  return (dispatch, getState) => {
    const url = getState().getIn(['statuses', id, 'url']);
    if (typeof url !== 'string' || !url) return;

    const text = getState().getIn(['compose', 'text'], '');
    if (!text.split(/\s+/).includes(url)) {
      const separator = text.endsWith('\n\n') ? '' : text.endsWith('\n') ? '\n' : '\n\n';
      dispatch(changeCompose(text.trim() ? text + separator + url : url));
    }
    dispatch(focusCompose());
  };
}

export function fetchPrivateBlueskyPosts(expand = false) {
  return async (dispatch, getState) => {
    const list = getState().getIn(['status_lists', 'privateBluesky']);
    if (list.get('isLoading') || (expand && !list.get('next'))) return;

    dispatch({ type: PRIVATE_BLUESKY_FETCH_REQUEST, skipLoading: true });
    try {
      let sinceId = list.get('latestId');
      let moreArrivals;
      do {
        const { data } = await api().get('/api/web/private_bluesky/posts', {
          params: { limit: 80, ...(expand ? { cursor: list.get('next') } : { since_id: sinceId }) },
        });
        const current = getState().getIn(['status_lists', 'privateBluesky']);
        const arrivals = (data.arrivals ?? []).filter(id => !current.get('items').has(id) && !current.get('hiddenIds').has(id));
        moreArrivals = !expand && data.more_arrivals && data.latest_id !== sinceId;
        sinceId = data.latest_id;
        dispatch(importFetchedStatuses(data.statuses));
        dispatch({ type: PRIVATE_BLUESKY_FETCH_SUCCESS, statuses: data.statuses, next: data.next_cursor, latestId: sinceId, arrivals, moreArrivals, expand, skipLoading: true });
      } while (moreArrivals);
    } catch (error) {
      dispatch({ type: PRIVATE_BLUESKY_FETCH_FAIL, error, skipLoading: true });
    }
  };
}

export function togglePrivateBlueskyFavourite(id) {
  return async (dispatch, getState) => {
    const status = getState().getIn(['statuses', id]);
    if (!status) return;
    const favourited = status.get('favourited');
    try {
      const { data } = await api().post(`/api/web/private_bluesky/posts/${privateBlueskyNumericId(id)}/${favourited ? 'unfavourite' : 'favourite'}`);
      dispatch(importFetchedStatus(data));
      dispatch(favourited ? unfavouriteSuccess(status) : favouriteSuccess(status));
    } catch (error) {
      dispatch(showAlertForError(error));
    }
  };
}

export function removePrivateBlueskySource(sourceId) {
  return async (dispatch) => {
    try {
      const { data } = await api().delete(`/api/web/private_bluesky/sources/${encodeURIComponent(sourceId)}`);
      dispatch({ type: PRIVATE_BLUESKY_SOURCES_UPDATE, sources: data });
      void dispatch(fetchPrivateBlueskyPosts());
    } catch (error) {
      dispatch(showAlertForError(error));
    }
  };
}

export function setPrivateBlueskyPostHidden(id, hidden) {
  return async (dispatch) => {
    try {
      const { data } = await api().post(`/api/web/private_bluesky/posts/${privateBlueskyNumericId(id)}/${hidden ? 'hide' : 'unhide'}`);
      dispatch(importFetchedStatus(data));
      dispatch({ type: PRIVATE_BLUESKY_POST_VISIBILITY_UPDATE, id, hidden });
      void dispatch(fetchPrivateBlueskyPosts());
      return true;
    } catch (error) {
      dispatch(showAlertForError(error));
      return false;
    }
  };
}
