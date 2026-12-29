import { useCallback } from 'react';

import { FormattedMessage } from 'react-intl';

import { changeSetting } from 'mastodon/actions/settings';
import { useAppDispatch } from 'mastodon/store';

import { useDeckSplitView } from '../util/deck_context';
import { deckScrollScope, useDeckFollowNewPosts } from '../util/deck_scroll';

export const DeckScrollSetting: React.FC<{ uuid: string }> = ({ uuid }) => {
  const dispatch = useAppDispatch();
  const lane = useDeckSplitView();
  const follow = useDeckFollowNewPosts();
  const handleChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      dispatch(
        changeSetting(
          ['deckFollowNewPosts', uuid, deckScrollScope(lane)],
          event.target.checked,
        ),
      );
    },
    [dispatch, lane, uuid],
  );

  return (
    <div className='deck-column-settings'>
      <label className='deck-column-settings__check'>
        <input type='checkbox' checked={follow} onChange={handleChange} />
        <FormattedMessage
          id='deck.settings.follow_new_posts'
          defaultMessage='Follow new posts when at the top'
        />
      </label>
    </div>
  );
};
