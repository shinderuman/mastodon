import { useCallback, useContext, useEffect, useId, useState } from 'react';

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
  selectPrivateBlueskyDiscoveryTag,
  selectPrivateBlueskySources,
} from '../util/private_bluesky';

export const PrivateBlueskyConfiguration: React.FC = () => {
  const dispatch = useAppDispatch();
  const discoveryEnabled = useAppSelector(selectPrivateBlueskyDiscoveryEnabled);
  const discoveryTag = useAppSelector(selectPrivateBlueskyDiscoveryTag);
  const [handle, setHandle] = useState('');
  const [adding, setAdding] = useState(false);
  const handleInputId = useId();
  const [tagDraft, setTagDraft] = useState(discoveryTag);
  const tagInputId = useId();
  const normalizedTagDraft = tagDraft
    .trim()
    .normalize('NFKC')
    .replace(/^#/, '');
  const tagInvalid = !/^[^\s#]{1,128}$/u.test(normalizedTagDraft);

  const saveDiscoveryTag = useCallback(() => {
    if (tagInvalid) return;
    dispatch(changeSetting(['privateBlueskyDiscoveryTag'], normalizedTagDraft));
    setTagDraft(normalizedTagDraft);
  }, [dispatch, normalizedTagDraft, tagInvalid]);

  const handleTagChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      setTagDraft(event.target.value);
    },
    [],
  );

  const handleTagKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLInputElement>) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        saveDiscoveryTag();
      }
    },
    [saveDiscoveryTag],
  );

  useEffect(() => {
    setTagDraft(discoveryTag);
  }, [discoveryTag]);

  const handleDiscoveryEnable = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      dispatch(
        changeSetting(['privateBlueskyDiscoveryEnabled'], event.target.checked),
      );
    },
    [dispatch],
  );
  const addAccount = useCallback(async () => {
    if (adding || !handle.trim()) return;
    setAdding(true);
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
      setAdding(false);
    }
  }, [adding, dispatch, handle]);

  const handleAccountChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      setHandle(event.target.value);
    },
    [],
  );

  const handleAccountKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLInputElement>) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        void addAccount();
      }
    },
    [addAccount],
  );

  const handleAddAccount = useCallback(() => {
    void addAccount();
  }, [addAccount]);

  return (
    <div className='deck-column-settings'>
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
        <label htmlFor={tagInputId}>
          <FormattedMessage
            id='deck.private_bluesky.discovery_tag'
            defaultMessage='Candidate discovery hashtag'
          />
        </label>
        <div className='private-bluesky-discovery-tag'>
          <input
            id={tagInputId}
            type='text'
            value={tagDraft}
            maxLength={129}
            onChange={handleTagChange}
            onKeyDown={handleTagKeyDown}
          />
          <button
            type='button'
            className='text-btn'
            onClick={saveDiscoveryTag}
            disabled={tagInvalid || normalizedTagDraft === discoveryTag}
          >
            <FormattedMessage
              id='deck.private_bluesky.save_discovery_tag'
              defaultMessage='Save tag'
            />
          </button>
        </div>
        <div>
          <FormattedMessage
            id='deck.private_bluesky.content_tags'
            defaultMessage='Posts and review samples use the hashtag column’s tag settings.'
          />
        </div>
      </section>
      <label htmlFor={handleInputId}>
        <FormattedMessage
          id='deck.private_bluesky.handle'
          defaultMessage='Bluesky handle'
        />
      </label>
      <input
        id={handleInputId}
        type='text'
        placeholder='example.bsky.social / https://bsky.app/profile/…'
        value={handle}
        disabled={adding}
        onChange={handleAccountChange}
        onKeyDown={handleAccountKeyDown}
      />
      <button
        type='button'
        className='text-btn'
        disabled={adding || !handle.trim()}
        onClick={handleAddAccount}
      >
        <FormattedMessage
          id='deck.private_bluesky.add'
          defaultMessage='Add account'
        />
      </button>
    </div>
  );
};

export const PrivateBlueskySettings: React.FC<{
  columnUuid?: string;
  onPendingCountChange?: (count: number | undefined) => void;
}> = ({ columnUuid, onPendingCountChange }) => {
  const dispatch = useAppDispatch();
  const history = useAppHistory();
  const openDeckReview = useContext(DeckReviewContext);
  const enabled = useAppSelector(selectPrivateBlueskyEnabled);
  const sources = useAppSelector(selectPrivateBlueskySources);

  useEffect(() => {
    if (!enabled) {
      onPendingCountChange?.(undefined);
      return;
    }
    const controller = new AbortController();
    const refresh = async () => {
      try {
        const { data } = await api().get<{ counts: { pending: number } }>(
          '/api/web/private_bluesky/candidates',
          { params: { limit: 1 }, signal: controller.signal },
        );
        if (!controller.signal.aborted)
          onPendingCountChange?.(data.counts.pending);
      } catch {
        if (!controller.signal.aborted) onPendingCountChange?.(undefined);
      }
    };
    void refresh();
    const timer = window.setInterval(() => void refresh(), 60_000);
    return () => {
      controller.abort();
      window.clearInterval(timer);
    };
  }, [enabled, onPendingCountChange, sources]);

  const handleEnable = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      dispatch(changeSetting(['privateBlueskyEnabled'], event.target.checked));
    },
    [dispatch],
  );
  const handleReview = useCallback(() => {
    if (openDeckReview)
      openDeckReview({
        columnUuid,
        provider: 'bluesky',
        initialTab: 'pending',
      });
    else
      history.push(
        `/bluesky/candidates?state=pending${columnUuid ? `&column_uuid=${encodeURIComponent(columnUuid)}` : ''}`,
      );
  }, [columnUuid, history, openDeckReview]);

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
      <button
        type='button'
        className='button private-bluesky-review-link'
        onClick={handleReview}
      >
        <FormattedMessage
          id='deck.management.open'
          defaultMessage='Open feed management'
        />
      </button>
    </>
  );
};
