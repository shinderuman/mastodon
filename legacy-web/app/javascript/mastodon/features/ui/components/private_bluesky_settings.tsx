import { useCallback, useContext, useEffect, useState } from 'react';

import { FormattedMessage } from 'react-intl';

import { showAlertForError } from 'mastodon/actions/alerts';
import {
  fetchPrivateBlueskyPosts,
  PRIVATE_BLUESKY_SOURCES_UPDATE,
} from 'mastodon/actions/private_bluesky';
import { changeSetting } from 'mastodon/actions/settings';
import api from 'mastodon/api';
import { useAppHistory } from 'mastodon/components/router';
import type { privateBlueskySources } from 'mastodon/initial_state';
import { useAppDispatch, useAppSelector } from 'mastodon/store';

import { DeckReviewContext } from '../util/deck_context';
import {
  selectPrivateBlueskyEnabled,
  selectPrivateBlueskyDiscoveryEnabled,
  selectPrivateBlueskySources,
} from '../util/private_bluesky';

import { PrivateBlueskyHiddenSettings } from './private_bluesky_hidden_settings';

export const PrivateBlueskySettings: React.FC = () => {
  const dispatch = useAppDispatch();
  const history = useAppHistory();
  const openDeckReview = useContext(DeckReviewContext);
  const enabled = useAppSelector(selectPrivateBlueskyEnabled);
  const discoveryEnabled = useAppSelector(selectPrivateBlueskyDiscoveryEnabled);
  const sources = useAppSelector(selectPrivateBlueskySources);
  const [handle, setHandle] = useState('');
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<number>();

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    const refresh = async () => {
      try {
        const { data } = await api().get<{ counts: { pending: number } }>(
          '/api/web/private_bluesky/candidates',
          { params: { limit: 1 } },
        );
        if (!cancelled) setPending(data.counts.pending);
      } catch {
        if (!cancelled) setPending(undefined);
      }
    };
    void refresh();
    const timer = window.setInterval(() => void refresh(), 60_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [enabled, sources]);

  const handleDiscoveryEnable = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      dispatch(
        changeSetting(['privateBlueskyDiscoveryEnabled'], event.target.checked),
      );
    },
    [dispatch],
  );
  const handleReview = useCallback(() => {
    if (openDeckReview) openDeckReview({ initialTab: 'pending' });
    else history.push('/bluesky/candidates');
  }, [history, openDeckReview]);

  const handleRegistered = useCallback(() => {
    if (openDeckReview) openDeckReview({ initialTab: 'followed' });
    else history.push('/bluesky/candidates?state=followed');
  }, [history, openDeckReview]);

  const updateSources = useCallback(async () => {
    setBusy(true);
    try {
      const { data } = await api().post<typeof privateBlueskySources>(
        '/api/web/private_bluesky/sources',
        { handle: handle.trim() },
      );
      dispatch({ type: PRIVATE_BLUESKY_SOURCES_UPDATE, sources: data });
      setHandle('');
      void dispatch(fetchPrivateBlueskyPosts());
    } catch (error) {
      dispatch(showAlertForError(error));
    } finally {
      setBusy(false);
    }
  }, [dispatch, handle]);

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
          <section className='deck-discovery-management'>
            <h3 className='deck-settings-heading'>
              <FormattedMessage
                id='deck.private_bluesky.discovery'
                defaultMessage='Follow candidate discovery'
              />
            </h3>
            <label className='deck-column-settings__check'>
              <input
                type='checkbox'
                checked={discoveryEnabled}
                onChange={handleDiscoveryEnable}
              />
              <FormattedMessage
                id='deck.private_bluesky.discovery_enable'
                defaultMessage='Discover follow candidates'
              />
            </label>
            <div className='private-bluesky-discovery-tag'>
              <FormattedMessage
                id='deck.private_bluesky.discovery_tag'
                defaultMessage='Hashtag'
              />
              <span>#AIイラスト</span>
            </div>
            <button
              type='button'
              className='button private-bluesky-review-link'
              onClick={handleReview}
            >
              <FormattedMessage
                id='deck.private_bluesky.review'
                defaultMessage='Review follow candidates'
              />
              {pending !== undefined && <span>{pending.toLocaleString()}</span>}
            </button>
            <button
              type='button'
              className='button private-bluesky-review-link'
              onClick={handleRegistered}
            >
              <FormattedMessage
                id='deck.private_bluesky.registered'
                defaultMessage='Registered accounts ({count})'
                values={{ count: sources.length }}
              />
            </button>
          </section>
          <PrivateBlueskyHiddenSettings />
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
