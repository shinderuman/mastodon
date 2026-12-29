import { useCallback, useState } from 'react';

import { FormattedMessage } from 'react-intl';

import { showAlertForError } from 'mastodon/actions/alerts';
import {
  fetchPrivateBlueskyPosts,
  PRIVATE_BLUESKY_SOURCES_UPDATE,
} from 'mastodon/actions/private_bluesky';
import { changeSetting } from 'mastodon/actions/settings';
import api from 'mastodon/api';
import type { privateBlueskySources } from 'mastodon/initial_state';
import { useAppDispatch, useAppSelector } from 'mastodon/store';

import {
  selectPrivateBlueskyEnabled,
  selectPrivateBlueskySources,
} from '../util/private_bluesky';

export const PrivateBlueskySettings: React.FC = () => {
  const dispatch = useAppDispatch();
  const enabled = useAppSelector(selectPrivateBlueskyEnabled);
  const sources = useAppSelector(selectPrivateBlueskySources);
  const [handle, setHandle] = useState('');
  const [busy, setBusy] = useState(false);

  const updateSources = useCallback(
    async (removeId?: string) => {
      setBusy(true);
      try {
        const { data } = removeId
          ? await api().delete<typeof privateBlueskySources>(
              `/api/web/private_bluesky/sources/${removeId}`,
            )
          : await api().post<typeof privateBlueskySources>(
              '/api/web/private_bluesky/sources',
              { handle: handle.trim() },
            );
        dispatch({ type: PRIVATE_BLUESKY_SOURCES_UPDATE, sources: data });
        if (!removeId) setHandle('');
        void dispatch(fetchPrivateBlueskyPosts());
      } catch (error) {
        dispatch(showAlertForError(error));
      } finally {
        setBusy(false);
      }
    },
    [dispatch, handle],
  );

  const handleEnable = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      dispatch(changeSetting(['privateBlueskyEnabled'], event.target.checked));
    },
    [dispatch],
  );

  const handleChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      setHandle(event.target.value);
    },
    [],
  );

  const handleAdd = useCallback(() => {
    void updateSources();
  }, [updateSources]);

  const handleRemove = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      void updateSources(event.currentTarget.value);
    },
    [updateSources],
  );

  const handleKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLInputElement>) => {
      if (event.key === 'Enter' && handle.trim() && !busy) {
        event.preventDefault();
        void updateSources();
      }
    },
    [busy, handle, updateSources],
  );

  return (
    <>
      <h3 className='deck-settings-heading'>
        <FormattedMessage
          id='deck.private_bluesky.sources'
          defaultMessage='Private Bluesky feed'
        />
      </h3>
      <label className='deck-column-settings__check'>
        <input type='checkbox' checked={enabled} onChange={handleEnable} />
        <FormattedMessage
          id='deck.private_bluesky.enable'
          defaultMessage='Enable Bluesky'
        />
      </label>
      {enabled && (
        <>
          {sources.map((source) => (
            <div key={source.did} className='deck-private-bluesky-source'>
              <span>{source.handle}</span>
              <button
                type='button'
                value={source.id}
                className='text-btn'
                disabled={busy}
                onClick={handleRemove}
              >
                <FormattedMessage
                  id='deck.private_bluesky.remove'
                  defaultMessage='Remove'
                />
              </button>
            </div>
          ))}
          <label>
            <FormattedMessage
              id='deck.private_bluesky.handle'
              defaultMessage='Bluesky handle'
            />
            <input
              type='text'
              placeholder='example.bsky.social / https://bsky.app/profile/…'
              value={handle}
              onChange={handleChange}
              onKeyDown={handleKeyDown}
            />
          </label>
          <button
            type='button'
            className='text-btn'
            disabled={busy || !handle.trim()}
            onClick={handleAdd}
          >
            <FormattedMessage
              id='deck.private_bluesky.add'
              defaultMessage='Add account'
            />
          </button>
        </>
      )}
    </>
  );
};
