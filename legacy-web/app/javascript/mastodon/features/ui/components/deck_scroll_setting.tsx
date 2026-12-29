import { useCallback } from 'react';

import { FormattedMessage } from 'react-intl';

import { changeSetting } from 'mastodon/actions/settings';
import { useAppDispatch } from 'mastodon/store';

import { useDeckFollowNewPosts } from '../util/deck_scroll';

export const DeckScrollSetting: React.FC<{ uuid: string }> = ({ uuid }) => {
  const dispatch = useAppDispatch();
  const follow = useDeckFollowNewPosts();
  const handleChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      dispatch(
        changeSetting(['deckFollowNewPosts', uuid], event.target.checked),
      );
    },
    [dispatch, uuid],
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
