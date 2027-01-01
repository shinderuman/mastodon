import { fromJS } from 'immutable';

import { COMPOSE_CHANGE, COMPOSE_FOCUS } from '../compose';
import { sharePrivateBlueskyPost } from '../private_bluesky';

const url = 'https://bsky.app/profile/example.bsky.social/post/abc';
const id = 'private-bluesky-1';

const share = (text, postId = id) => {
  let state = fromJS({ compose: { text, mounted: 1 }, statuses: { [id]: { url } } });
  const actions = [];
  const dispatch = action => {
    if (typeof action === 'function') return action(dispatch, () => state);
    actions.push(action.type);
    if (action.type === COMPOSE_CHANGE) state = state.setIn(['compose', 'text'], action.text);
    return action;
  };
  sharePrivateBlueskyPost(postId)(dispatch, () => state);
  return { text: state.getIn(['compose', 'text']), actions };
};

describe('Bluesky post sharing', () => {
  it('copies the post URL into an empty composer without submitting or boosting', () => {
    expect(share('')).toEqual({ text: url, actions: [COMPOSE_CHANGE, COMPOSE_FOCUS] });
  });

  it('appends to the draft and avoids inserting the same URL again', () => {
    expect(share('既存の文章\n').text).toBe(`既存の文章\n\n${url}`);
    expect(share(`既存の文章\n\n${url}`)).toEqual({ text: `既存の文章\n\n${url}`, actions: [COMPOSE_FOCUS] });
    expect(share('existing', 'missing')).toEqual({ text: 'existing', actions: [] });
  });
});
