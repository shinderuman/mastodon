import type { Map as ImmutableMap, List as ImmutableList } from 'immutable';

import { createAppThunk } from 'mastodon/store/typed_functions';

import { replyComposeById } from './compose';
import { editStatus } from './statuses';
import { isNonStatusId } from './timelines_typed';

export const editOrReplyRecentPost = createAppThunk(
  (reply: boolean, { dispatch, getState }) => {
    const state = getState();
    const compose = state.compose as ImmutableMap<string, unknown>;
    const me = (state.meta as ImmutableMap<string, unknown>).get('me') as
      | string
      | undefined;
    const text = compose.get('text');
    const spoiler = compose.get('spoiler_text');
    const media = compose.get('media_attachments') as ImmutableList<unknown>;

    if (
      !me ||
      !compose.get('mounted') ||
      typeof text !== 'string' ||
      text.trim() ||
      (typeof spoiler === 'string' && spoiler.trim()) ||
      media.size ||
      compose.get('poll') ||
      compose.get('quoted_status_id') ||
      compose.get('is_uploading') ||
      compose.get('is_submitting') ||
      !state.modal.get('stack').isEmpty()
    )
      return false;

    const home = (state.timelines as ImmutableMap<string, unknown>).getIn([
      'home',
      'items',
    ]) as ImmutableList<string> | undefined;
    const id = home?.find((statusId) => {
      if (isNonStatusId(statusId)) return false;
      const status = state.statuses.get(statusId);
      return status?.get('account') === me && !status.get('reblog');
    });

    if (!id) return false;
    if (reply) dispatch(replyComposeById(id));
    else dispatch(editStatus(id));
    return true;
  },
);
