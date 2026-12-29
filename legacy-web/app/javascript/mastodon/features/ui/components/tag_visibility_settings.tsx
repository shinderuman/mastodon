import { useCallback, useEffect, useState } from 'react';

import { FormattedMessage } from 'react-intl';

import type { Collection } from 'immutable';

import { showAlertForError } from 'mastodon/actions/alerts';
import { changeSetting } from 'mastodon/actions/settings';
import api from 'mastodon/api';
import { useAppDispatch, useAppSelector } from 'mastodon/store';

export const TagVisibilitySettings: React.FC<{ columnUuid: string }> = ({
  columnUuid,
}) => {
  const dispatch = useAppDispatch();
  const includeUnlisted = useAppSelector(
    (state) =>
      (state.settings as Collection<string, unknown>).getIn([
        'privateTagTimeline',
        columnUuid,
        'unlisted',
      ]) === true,
  );
  const includeFollowers = useAppSelector(
    (state) =>
      (state.settings as Collection<string, unknown>).getIn([
        'privateTagTimeline',
        columnUuid,
        'followers',
      ]) === true,
  );
  const changeVisibility = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      dispatch(
        changeSetting(
          ['privateTagTimeline', columnUuid, event.target.name],
          event.target.checked,
        ),
      );
    },
    [columnUuid, dispatch],
  );
  const [followAccountConfigured, setFollowAccountConfigured] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    void api()
      .get<{ saved: boolean }>(
        `/api/web/tag_discovery/${encodeURIComponent(columnUuid)}`,
        { signal: controller.signal },
      )
      .then(({ data }) => {
        if (!controller.signal.aborted) setFollowAccountConfigured(data.saved);
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) dispatch(showAlertForError(error));
      });
    return () => {
      controller.abort();
    };
  }, [columnUuid, dispatch]);

  return (
    <div className='deck-column-settings deck-tag-visibility-settings'>
      <h3 className='deck-settings-heading'>
        <FormattedMessage
          id='deck.visibility.title'
          defaultMessage='Additional post visibility'
        />
      </h3>
      <label className='deck-column-settings__check'>
        <input
          type='checkbox'
          name='unlisted'
          checked={includeUnlisted}
          onChange={changeVisibility}
        />
        <FormattedMessage
          id='deck.visibility.include_unlisted'
          defaultMessage='Include quiet public posts'
        />
      </label>
      <label className='deck-column-settings__check'>
        <input
          type='checkbox'
          name='followers'
          checked={includeFollowers}
          onChange={changeVisibility}
          disabled={!followAccountConfigured}
        />
        <FormattedMessage
          id='deck.visibility.include_followers'
          defaultMessage='Include followers-only posts visible to the following account'
        />
      </label>
    </div>
  );
};
