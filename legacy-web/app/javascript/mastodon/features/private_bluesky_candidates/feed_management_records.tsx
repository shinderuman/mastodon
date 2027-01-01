import { useCallback, useEffect, useRef, useState } from 'react';

import {
  FormattedDate,
  FormattedMessage,
  FormattedTime,
  useIntl,
} from 'react-intl';

import { showAlertForError } from 'mastodon/actions/alerts';
import {
  fetchPrivateBlueskyPosts,
  PRIVATE_BLUESKY_SOURCES_UPDATE,
  setPrivateBlueskyPostHidden,
} from 'mastodon/actions/private_bluesky';
import api from 'mastodon/api';
import type { privateBlueskySources } from 'mastodon/initial_state';
import { useAppDispatch } from 'mastodon/store';

interface RecordPage<T> {
  items: T[];
  next_id: string | null;
}

interface DiscoveryRecord {
  id: string;
  acct: string;
  display_name: string;
  avatar_url: string | null;
  profile_url: string;
  followed_at: string | null;
  updated_at: string;
  excluded: boolean;
  review_tier: 1 | 2 | 3 | null;
}

interface HiddenPost {
  id: string;
  url: string;
  text: string;
  handle: string;
  display_name: string;
  avatar_url: string | null;
  hidden_at: string;
  preview_url: string | null;
  sensitive: boolean;
}

function useRecordPage<T extends { id: string }>(endpoint: string) {
  const dispatch = useAppDispatch();
  const controller = useRef<AbortController | null>(null);
  const [page, setPage] = useState<RecordPage<T>>({ items: [], next_id: null });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  const load = useCallback(
    async (before?: string) => {
      controller.current?.abort();
      const request = new AbortController();
      controller.current = request;
      setLoading(true);
      setError(false);
      try {
        const { data } = await api().get<RecordPage<T>>(endpoint, {
          params: before ? { before_id: before } : undefined,
          signal: request.signal,
        });
        if (request.signal.aborted) return;
        setPage((current) =>
          before
            ? {
                ...data,
                items: [
                  ...current.items,
                  ...data.items.filter(
                    (item) =>
                      !current.items.some(
                        (previous) => previous.id === item.id,
                      ),
                  ),
                ],
              }
            : data,
        );
      } catch (requestError) {
        if (request.signal.aborted) return;
        setError(true);
        dispatch(showAlertForError(requestError));
      } finally {
        if (!request.signal.aborted) setLoading(false);
      }
    },
    [dispatch, endpoint],
  );

  useEffect(() => {
    void load();
    return () => controller.current?.abort();
  }, [load]);

  const loadMore = useCallback(() => {
    if (page.next_id) void load(page.next_id);
  }, [load, page.next_id]);
  const reload = useCallback(() => {
    void load();
  }, [load]);

  return { page, setPage, loading, error, loadMore, reload };
}

const RecordsFooter: React.FC<{
  loading: boolean;
  busy: boolean;
  error: boolean;
  empty: boolean;
  hasMore: boolean;
  hidden?: boolean;
  onMore: () => void;
  onReload: () => void;
}> = ({ loading, busy, error, empty, hasMore, hidden, onMore, onReload }) => (
  <div className='feed-management__records-footer'>
    {loading && (
      <FormattedMessage
        id='loading_indicator.label'
        defaultMessage='Loading…'
      />
    )}
    {error && (
      <button
        type='button'
        className='button button-secondary'
        onClick={onReload}
      >
        <FormattedMessage id='deck.discovery.retry' defaultMessage='Retry' />
      </button>
    )}
    {!loading &&
      !error &&
      empty &&
      (hidden ? (
        <FormattedMessage
          id='deck.private_bluesky.no_hidden_posts'
          defaultMessage='No hidden posts'
        />
      ) : (
        <FormattedMessage
          id='deck.discovery.empty'
          defaultMessage='No entries'
        />
      ))}
    {!error && hasMore && (
      <button
        type='button'
        className='button button-secondary'
        disabled={busy}
        onClick={onMore}
      >
        <FormattedMessage id='status.load_more' defaultMessage='Load more' />
      </button>
    )}
  </div>
);

export const FollowBotRecords: React.FC<{
  columnUuid: string;
  view: 'history' | 'exclusions';
}> = ({ columnUuid, view }) => {
  const intl = useIntl();
  const dispatch = useAppDispatch();
  const path = `/api/web/tag_discovery/${encodeURIComponent(columnUuid)}`;
  const { page, setPage, loading, error, loadMore, reload } =
    useRecordPage<DiscoveryRecord>(`${path}/${view}`);
  const [saving, setSaving] = useState(false);
  const [exclusion, setExclusion] = useState('');
  const busy = loading || saving;
  const isHistory = view === 'history';

  const exclude = useCallback(
    async (acct: string) => {
      if (busy) return;
      setSaving(true);
      try {
        const { data } = await api().post<DiscoveryRecord>(
          `${path}/exclusions`,
          { acct: acct.trim() },
        );
        setPage((current) => ({
          ...current,
          items: isHistory
            ? current.items.map((item) => (item.id === data.id ? data : item))
            : [data, ...current.items.filter((item) => item.id !== data.id)],
        }));
        setExclusion('');
      } catch (requestError) {
        dispatch(showAlertForError(requestError));
      } finally {
        setSaving(false);
      }
    },
    [busy, dispatch, isHistory, path, setPage],
  );

  const handleExclude = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      void exclude(event.currentTarget.value);
    },
    [exclude],
  );
  const handleInput = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      setExclusion(event.target.value);
    },
    [],
  );
  const handleSubmit = useCallback(
    (event: React.FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      if (exclusion.trim()) void exclude(exclusion);
    },
    [exclude, exclusion],
  );
  const unexclude = useCallback(
    async (id: string) => {
      if (busy) return;
      setSaving(true);
      try {
        await api().delete(`${path}/exclusions/${encodeURIComponent(id)}`);
        setPage((current) => ({
          ...current,
          items: current.items.filter((item) => item.id !== id),
        }));
      } catch (requestError) {
        dispatch(showAlertForError(requestError));
      } finally {
        setSaving(false);
      }
    },
    [busy, dispatch, path, setPage],
  );
  const handleUnexclude = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      void unexclude(event.currentTarget.value);
    },
    [unexclude],
  );

  return (
    <div className='scrollable private-bluesky-review__body feed-management__records'>
      {!isHistory && (
        <form className='feed-management__form' onSubmit={handleSubmit}>
          <input
            type='text'
            value={exclusion}
            onChange={handleInput}
            disabled={busy}
            placeholder='user@example.com'
            aria-label={intl.formatMessage({
              id: 'deck.discovery.exclusions',
              defaultMessage: 'Excluded accounts',
            })}
          />
          <button
            type='submit'
            className='button'
            disabled={busy || !exclusion.trim()}
          >
            <FormattedMessage
              id='deck.management.add_exclusion'
              defaultMessage='Add exclusion'
            />
          </button>
        </form>
      )}
      {page.items.length > 0 && (
        <table className='feed-management__table'>
          <thead>
            <tr>
              <th scope='col'>
                <FormattedMessage
                  id='deck.management.account'
                  defaultMessage='Account'
                />
              </th>
              {!isHistory && <th scope='col'>Tier</th>}
              <th scope='col'>
                <FormattedMessage
                  {...(isHistory
                    ? {
                        id: 'deck.management.followed_at',
                        defaultMessage: 'Followed at',
                      }
                    : {
                        id: 'deck.management.updated_at',
                        defaultMessage: 'Updated at',
                      })}
                />
              </th>
              {isHistory && (
                <th scope='col'>
                  <FormattedMessage
                    id='deck.management.exclusion_state'
                    defaultMessage='Exclusion'
                  />
                </th>
              )}
              <th scope='col'>
                <FormattedMessage
                  id='deck.management.action'
                  defaultMessage='Action'
                />
              </th>
            </tr>
          </thead>
          <tbody>
            {page.items.map((record) => {
              const date = isHistory ? record.followed_at : record.updated_at;
              return (
                <tr key={record.id}>
                  <td>
                    <a
                      className='private-bluesky-review__account'
                      href={record.profile_url}
                      target='_blank'
                      rel='noopener noreferrer'
                    >
                      {record.avatar_url && (
                        <img
                          src={record.avatar_url}
                          alt=''
                          width='40'
                          height='40'
                          loading='lazy'
                        />
                      )}
                      <span>
                        <strong>{record.display_name || record.acct}</strong>
                        <small>@{record.acct}</small>
                      </span>
                    </a>
                  </td>
                  {!isHistory && <td>Tier {record.review_tier ?? 1}</td>}
                  <td>
                    {date && (
                      <>
                        <FormattedDate value={date} />{' '}
                        <FormattedTime value={date} />
                      </>
                    )}
                  </td>
                  {isHistory && (
                    <td>
                      {record.excluded ? (
                        <FormattedMessage
                          id='deck.private_bluesky.excluded'
                          defaultMessage='Excluded'
                        />
                      ) : (
                        '—'
                      )}
                    </td>
                  )}
                  <td>
                    {isHistory ? (
                      <button
                        type='button'
                        className='button button-secondary'
                        value={record.acct}
                        onClick={handleExclude}
                        disabled={busy || record.excluded}
                      >
                        <FormattedMessage
                          id='deck.discovery.exclude'
                          defaultMessage='Exclude'
                        />
                      </button>
                    ) : (
                      <button
                        type='button'
                        className='button button-secondary'
                        value={record.id}
                        onClick={handleUnexclude}
                        disabled={busy}
                      >
                        <FormattedMessage
                          id='deck.management.unexclude'
                          defaultMessage='Undo exclusion'
                        />
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      <RecordsFooter
        loading={loading}
        busy={busy}
        error={error}
        empty={!page.items.length}
        hasMore={!!page.next_id}
        onMore={loadMore}
        onReload={reload}
      />
    </div>
  );
};

export const HiddenBlueskyPosts: React.FC = () => {
  const dispatch = useAppDispatch();
  const { page, setPage, loading, error, loadMore, reload } =
    useRecordPage<HiddenPost>('/api/web/private_bluesky/hidden');
  const [saving, setSaving] = useState(false);
  const busy = loading || saving;
  const restore = useCallback(
    async (id: string) => {
      if (busy) return;
      setSaving(true);
      try {
        if (await dispatch(setPrivateBlueskyPostHidden(id, false))) {
          setPage((current) => ({
            ...current,
            items: current.items.filter((post) => post.id !== id),
          }));
        }
      } finally {
        setSaving(false);
      }
    },
    [busy, dispatch, setPage],
  );
  const handleRestore = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      void restore(event.currentTarget.value);
    },
    [restore],
  );

  return (
    <div className='scrollable private-bluesky-review__body feed-management__records'>
      {page.items.map((post) => (
        <article key={post.id} className='feed-management__hidden-post'>
          <div>
            <div className='private-bluesky-review__account'>
              {post.avatar_url && (
                <img
                  src={post.avatar_url}
                  alt=''
                  width='40'
                  height='40'
                  loading='lazy'
                />
              )}
              <span>
                <strong>{post.display_name || post.handle}</strong>
                <small>@{post.handle}</small>
              </span>
            </div>
            <p>{post.text}</p>
            <small className='private-bluesky-review__last'>
              <FormattedMessage
                id='deck.management.hidden_at'
                defaultMessage='Hidden at'
              />{' '}
              <FormattedDate value={post.hidden_at} />{' '}
              <FormattedTime value={post.hidden_at} />
              {' · '}
              <a href={post.url} target='_blank' rel='noopener noreferrer'>
                <FormattedMessage
                  id='deck.private_bluesky.original_post'
                  defaultMessage='Original post'
                />
              </a>
            </small>
          </div>
          <div className='feed-management__preview'>
            {post.preview_url && !post.sensitive && (
              <a href={post.url} target='_blank' rel='noopener noreferrer'>
                <img src={post.preview_url} alt='' loading='lazy' />
              </a>
            )}
          </div>
          <button
            type='button'
            className='button button-secondary'
            value={post.id}
            onClick={handleRestore}
            disabled={busy}
          >
            <FormattedMessage
              id='deck.private_bluesky.unhide_post'
              defaultMessage='Show this Bluesky post'
            />
          </button>
        </article>
      ))}
      <RecordsFooter
        loading={loading}
        busy={busy}
        error={error}
        empty={!page.items.length}
        hasMore={!!page.next_id}
        hidden
        onMore={loadMore}
        onReload={reload}
      />
    </div>
  );
};

export const BlueskyManualAdd: React.FC<{
  onAdded: (candidateId: string) => void;
  disabled: boolean;
  onBusyChange: (busy: boolean) => void;
}> = ({ onAdded, disabled, onBusyChange }) => {
  const intl = useIntl();
  const dispatch = useAppDispatch();
  const [handle, setHandle] = useState('');
  const [busy, setBusy] = useState(false);
  const handleInput = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      setHandle(event.target.value);
    },
    [],
  );
  const addAccount = useCallback(async () => {
    if (busy || disabled || !handle.trim()) return;
    setBusy(true);
    onBusyChange(true);
    try {
      const { data } = await api().post<{
        sources: typeof privateBlueskySources;
        candidate_id: string;
      }>('/api/web/private_bluesky/sources', {
        handle: handle.trim(),
        include_candidate: true,
      });
      dispatch({
        type: PRIVATE_BLUESKY_SOURCES_UPDATE,
        sources: data.sources,
      });
      void dispatch(fetchPrivateBlueskyPosts());
      setHandle('');
      onAdded(data.candidate_id);
    } catch (error) {
      dispatch(showAlertForError(error));
    } finally {
      setBusy(false);
      onBusyChange(false);
    }
  }, [busy, disabled, dispatch, handle, onAdded, onBusyChange]);
  const handleSubmit = useCallback(
    (event: React.FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      void addAccount();
    },
    [addAccount],
  );
  return (
    <form
      className='feed-management__form feed-management__manual-add'
      onSubmit={handleSubmit}
    >
      <strong>
        <FormattedMessage
          id='deck.management.manual_add'
          defaultMessage='Manually add account'
        />
      </strong>
      <input
        type='text'
        value={handle}
        onChange={handleInput}
        disabled={busy || disabled}
        placeholder='https://bsky.app/profile/… / example.bsky.social'
        aria-label={intl.formatMessage({
          id: 'deck.private_bluesky.handle',
          defaultMessage: 'Bluesky handle',
        })}
      />
      <button
        type='submit'
        className='button'
        disabled={busy || disabled || !handle.trim()}
      >
        <FormattedMessage
          id='deck.private_bluesky.add'
          defaultMessage='Add account'
        />
      </button>
      <small className='feed-management__form-hint'>
        <FormattedMessage
          id='deck.management.manual_add_hint'
          defaultMessage='Added accounts appear in the Following tab.'
        />
      </small>
    </form>
  );
};
