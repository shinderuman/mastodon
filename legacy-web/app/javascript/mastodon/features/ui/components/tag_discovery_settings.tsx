import { useCallback, useEffect, useState } from 'react';

import { FormattedMessage, FormattedDate, FormattedTime } from 'react-intl';

import type { Collection } from 'immutable';

import { showAlertForError } from 'mastodon/actions/alerts';
import { changeSetting } from 'mastodon/actions/settings';
import api from 'mastodon/api';
import { useAppDispatch, useAppSelector } from 'mastodon/store';

interface DiscoverySource {
  host: string;
  last_error: string | null;
}

interface DiscoveryConfig {
  saved: boolean;
  enabled: boolean;
  follow_account: string;
  interval_minutes: number;
  only_media: boolean;
  japanese_only: boolean;
  tag_mode: 'column' | 'custom';
  custom_tags: string[];
  sources: DiscoverySource[];
}

interface DiscoveryRecord {
  id: string;
  acct: string;
  source_host: string | null;
  followed_at: string | null;
  excluded: boolean;
}

interface RecordPage {
  items: DiscoveryRecord[];
  next_id: string | null;
}

type RecordView = 'history' | 'exclusions';

const intervals = [5, 10, 15, 30, 60];

export const TagDiscoverySettings: React.FC<{ columnUuid: string }> = ({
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
  const path = `/api/web/tag_discovery/${encodeURIComponent(columnUuid)}`;
  const [config, setConfig] = useState<DiscoveryConfig | null>(null);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [host, setHost] = useState('');
  const [tags, setTags] = useState('');
  const [view, setView] = useState<RecordView | null>(null);
  const [records, setRecords] = useState<RecordPage>({
    items: [],
    next_id: null,
  });
  const [exclusion, setExclusion] = useState('');
  const [loadingError, setLoadingError] = useState(false);

  const loadConfig = useCallback(
    async (signal?: AbortSignal) => {
      setLoadingError(false);
      try {
        const { data } = await api().get<DiscoveryConfig>(path, { signal });
        if (signal?.aborted) return;
        setConfig(data);
        setTags(data.custom_tags.join(' '));
        setDirty(!data.saved);
      } catch (error) {
        if (signal?.aborted) return;
        setLoadingError(true);
        dispatch(showAlertForError(error));
      }
    },
    [dispatch, path],
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadConfig(controller.signal);
    return () => {
      controller.abort();
    };
  }, [loadConfig]);

  const update = useCallback((changes: Partial<DiscoveryConfig>) => {
    setConfig((current) => (current ? { ...current, ...changes } : current));
    setDirty(true);
  }, []);

  const changeCheckbox = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      update({ [event.target.name]: event.target.checked });
    },
    [update],
  );

  const changeAccount = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      update({ follow_account: event.target.value });
    },
    [update],
  );

  const changeInterval = useCallback(
    (event: React.ChangeEvent<HTMLSelectElement>) => {
      update({ interval_minutes: Number(event.target.value) });
    },
    [update],
  );

  const changeTagMode = useCallback(
    (event: React.ChangeEvent<HTMLSelectElement>) => {
      update({
        tag_mode: event.target.value === 'custom' ? 'custom' : 'column',
      });
    },
    [update],
  );

  const changeTags = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      setTags(event.target.value);
      setDirty(true);
    },
    [],
  );

  const changeHost = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      setHost(event.target.value);
    },
    [],
  );

  const addHost = useCallback(async () => {
    if (!config || busy || !host.trim()) return;
    setBusy(true);
    try {
      const { data } = await api().post<{ host: string }>(`${path}/probe`, {
        host,
      });
      if (!config.sources.some((source) => source.host === data.host)) {
        update({
          sources: [...config.sources, { host: data.host, last_error: null }],
        });
      }
      setHost('');
    } catch (error) {
      dispatch(showAlertForError(error));
    } finally {
      setBusy(false);
    }
  }, [busy, config, dispatch, host, path, update]);

  const handleAddHost = useCallback(() => {
    void addHost();
  }, [addHost]);

  const handleHostKey = useCallback(
    (event: React.KeyboardEvent<HTMLInputElement>) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        void addHost();
      }
    },
    [addHost],
  );

  const removeHost = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      if (config)
        update({
          sources: config.sources.filter(
            (source) => source.host !== event.currentTarget.value,
          ),
        });
    },
    [config, update],
  );

  const save = useCallback(async () => {
    if (!config || busy) return;
    setBusy(true);
    try {
      const { data } = await api().put<DiscoveryConfig>(path, {
        enabled: config.enabled,
        follow_account: config.follow_account,
        interval_minutes: config.interval_minutes,
        only_media: config.only_media,
        japanese_only: config.japanese_only,
        tag_mode: config.tag_mode,
        custom_tags: tags.split(/[\s,、]+/).filter(Boolean),
        hosts: config.sources.map((source) => source.host),
      });
      setConfig(data);
      setTags(data.custom_tags.join(' '));
      setDirty(false);
      setView(null);
    } catch (error) {
      dispatch(showAlertForError(error));
    } finally {
      setBusy(false);
    }
  }, [busy, config, dispatch, path, tags]);

  const handleSave = useCallback(() => {
    void save();
  }, [save]);

  const loadRecords = useCallback(
    async (target: RecordView, before?: string) => {
      setBusy(true);
      try {
        const { data } = await api().get<RecordPage>(`${path}/${target}`, {
          params: before ? { before_id: before } : undefined,
        });
        setRecords((current) =>
          before ? { ...data, items: [...current.items, ...data.items] } : data,
        );
        setView(target);
      } catch (error) {
        dispatch(showAlertForError(error));
      } finally {
        setBusy(false);
      }
    },
    [dispatch, path],
  );

  const toggleView = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      const target = event.currentTarget.value as RecordView;
      if (view === target) setView(null);
      else void loadRecords(target);
    },
    [loadRecords, view],
  );

  const loadMore = useCallback(() => {
    if (view && records.next_id) void loadRecords(view, records.next_id);
  }, [loadRecords, records.next_id, view]);

  const changeExclusion = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      setExclusion(event.target.value);
    },
    [],
  );

  const exclude = useCallback(
    async (acct: string) => {
      setBusy(true);
      try {
        const { data } = await api().post<DiscoveryRecord>(
          `${path}/exclusions`,
          { acct },
        );
        setRecords((current) => ({
          ...current,
          items:
            view === 'history'
              ? current.items.map((item) => (item.id === data.id ? data : item))
              : [data, ...current.items.filter((item) => item.id !== data.id)],
        }));
        setExclusion('');
      } catch (error) {
        dispatch(showAlertForError(error));
      } finally {
        setBusy(false);
      }
    },
    [dispatch, path, view],
  );

  const handleExclude = useCallback(() => {
    if (exclusion.trim()) void exclude(exclusion);
  }, [exclude, exclusion]);
  const excludeFromHistory = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      void exclude(event.currentTarget.value);
    },
    [exclude],
  );

  const unexclude = useCallback(
    async (id: string) => {
      setBusy(true);
      try {
        await api().delete(`${path}/exclusions/${id}`);
        setRecords((current) => ({
          ...current,
          items: current.items.filter((item) => item.id !== id),
        }));
      } catch (error) {
        dispatch(showAlertForError(error));
      } finally {
        setBusy(false);
      }
    },
    [dispatch, path],
  );

  const handleUnexclude = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      void unexclude(event.currentTarget.value);
    },
    [unexclude],
  );
  const retryLoad = useCallback(() => {
    void loadConfig();
  }, [loadConfig]);

  if (!config)
    return loadingError ? (
      <button type='button' className='text-btn' onClick={retryLoad}>
        <FormattedMessage id='deck.discovery.retry' defaultMessage='Retry' />
      </button>
    ) : (
      <FormattedMessage
        id='loading_indicator.label'
        defaultMessage='Loading…'
      />
    );

  return (
    <div className='deck-column-settings deck-discovery-settings'>
      <h3 className='deck-settings-heading'>
        <FormattedMessage
          id='deck.discovery.visibility'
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
          id='deck.discovery.include_unlisted'
          defaultMessage='Include quiet public posts'
        />
      </label>
      <label className='deck-column-settings__check'>
        <input
          type='checkbox'
          name='followers'
          checked={includeFollowers}
          onChange={changeVisibility}
          disabled={!config.saved}
        />
        <FormattedMessage
          id='deck.discovery.include_followers'
          defaultMessage='Include followers-only posts visible to the following account'
        />
      </label>
      <label className='deck-column-settings__check'>
        <input
          type='checkbox'
          name='enabled'
          checked={config.enabled}
          onChange={changeCheckbox}
          disabled={busy}
        />
        <FormattedMessage
          id='deck.discovery.enable'
          defaultMessage='Enable auto-follow'
        />
      </label>
      {config.enabled && (
        <>
          <label className='deck-column-settings__field'>
            <FormattedMessage
              id='deck.discovery.follow_account'
              defaultMessage='Following account'
            />
            <input
              type='text'
              value={config.follow_account}
              onChange={changeAccount}
              disabled={busy}
            />
          </label>
          <label className='deck-column-settings__field'>
            <FormattedMessage
              id='deck.discovery.interval'
              defaultMessage='Polling interval'
            />
            <select
              value={config.interval_minutes}
              onChange={changeInterval}
              disabled={busy}
            >
              {intervals.map((minutes) => (
                <option key={minutes} value={minutes}>
                  <FormattedMessage
                    id='deck.discovery.minutes'
                    defaultMessage='{minutes} min'
                    values={{ minutes }}
                  />
                </option>
              ))}
            </select>
          </label>
          <h3 className='deck-settings-heading'>
            <FormattedMessage
              id='deck.discovery.servers'
              defaultMessage='Patrol servers'
            />
          </h3>
          {config.sources.map((source) => (
            <div key={source.host} className='deck-private-bluesky-source'>
              <span>
                {source.host}
                {source.last_error && (
                  <small className='deck-discovery-error'>
                    <FormattedMessage
                      id='deck.discovery.source_error'
                      defaultMessage='Fetch failed'
                    />
                  </small>
                )}
              </span>
              <button
                type='button'
                className='text-btn'
                value={source.host}
                disabled={busy}
                onClick={removeHost}
              >
                <FormattedMessage
                  id='deck.discovery.remove'
                  defaultMessage='Remove'
                />
              </button>
            </div>
          ))}
          <div className='deck-discovery-input-row'>
            <input
              type='text'
              aria-label='Server domain'
              placeholder='example.com'
              value={host}
              onChange={changeHost}
              onKeyDown={handleHostKey}
              disabled={busy}
            />
            <button
              type='button'
              className='text-btn'
              disabled={busy || !host.trim()}
              onClick={handleAddHost}
            >
              <FormattedMessage id='deck.discovery.add' defaultMessage='Add' />
            </button>
          </div>
          <h3 className='deck-settings-heading'>
            <FormattedMessage
              id='deck.discovery.conditions'
              defaultMessage='Search conditions'
            />
          </h3>
          <label className='deck-column-settings__field'>
            <FormattedMessage
              id='deck.discovery.tags'
              defaultMessage='Search tags'
            />
            <select
              value={config.tag_mode}
              onChange={changeTagMode}
              disabled={busy}
            >
              <option value='column'>
                <FormattedMessage
                  id='deck.discovery.column_tags'
                  defaultMessage='Column tags'
                />
              </option>
              <option value='custom'>
                <FormattedMessage
                  id='deck.discovery.custom_tags'
                  defaultMessage='Custom tags'
                />
              </option>
            </select>
          </label>
          {config.tag_mode === 'custom' && (
            <input
              type='text'
              aria-label='Search tags'
              placeholder='AIイラスト aiart'
              value={tags}
              onChange={changeTags}
              disabled={busy}
            />
          )}
          <label className='deck-column-settings__check'>
            <input
              type='checkbox'
              name='only_media'
              checked={config.only_media}
              onChange={changeCheckbox}
              disabled={busy}
            />
            <FormattedMessage
              id='deck.discovery.only_media'
              defaultMessage='Only posts with images'
            />
          </label>
          <label className='deck-column-settings__check'>
            <input
              type='checkbox'
              name='japanese_only'
              checked={config.japanese_only}
              onChange={changeCheckbox}
              disabled={busy}
            />
            <FormattedMessage
              id='deck.discovery.japanese_only'
              defaultMessage='Limit to Japanese-language communities'
            />
          </label>
        </>
      )}
      <button
        type='button'
        className='button'
        disabled={
          busy ||
          !dirty ||
          (config.enabled &&
            (!config.follow_account.trim() ||
              config.sources.length === 0 ||
              (config.tag_mode === 'custom' && !tags.trim())))
        }
        onClick={handleSave}
      >
        <FormattedMessage
          id='deck.discovery.save'
          defaultMessage='Save settings'
        />
      </button>
      {config.saved && (
        <div className='deck-discovery-management'>
          <div className='deck-discovery-input-row'>
            <button
              type='button'
              className='text-btn'
              value='history'
              aria-expanded={view === 'history'}
              disabled={busy || dirty}
              onClick={toggleView}
            >
              <FormattedMessage
                id='deck.discovery.history'
                defaultMessage='Follow history'
              />
            </button>
            <button
              type='button'
              className='text-btn'
              value='exclusions'
              aria-expanded={view === 'exclusions'}
              disabled={busy || dirty}
              onClick={toggleView}
            >
              <FormattedMessage
                id='deck.discovery.exclusions'
                defaultMessage='Excluded accounts'
              />
            </button>
          </div>
          {view && !dirty && (
            <>
              {records.items.map((record) => (
                <div className='deck-private-bluesky-source' key={record.id}>
                  <span>
                    {record.acct}
                    {view === 'history' && record.followed_at && (
                      <small className='deck-discovery-date'>
                        <FormattedDate value={record.followed_at} />{' '}
                        <FormattedTime value={record.followed_at} />
                      </small>
                    )}
                  </span>
                  {view === 'history' ? (
                    <button
                      type='button'
                      className='text-btn'
                      value={record.acct}
                      onClick={excludeFromHistory}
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
                      className='text-btn'
                      value={record.id}
                      onClick={handleUnexclude}
                      disabled={busy}
                    >
                      <FormattedMessage
                        id='deck.discovery.remove'
                        defaultMessage='Remove'
                      />
                    </button>
                  )}
                </div>
              ))}
              {records.items.length === 0 && (
                <FormattedMessage
                  id='deck.discovery.empty'
                  defaultMessage='No entries'
                />
              )}
              {records.next_id && (
                <button
                  type='button'
                  className='text-btn'
                  disabled={busy}
                  onClick={loadMore}
                >
                  <FormattedMessage
                    id='status.load_more'
                    defaultMessage='Load more'
                  />
                </button>
              )}
              {view === 'exclusions' && (
                <div className='deck-discovery-input-row'>
                  <input
                    type='text'
                    aria-label='Excluded account'
                    value={exclusion}
                    placeholder='user@example.com'
                    onChange={changeExclusion}
                    disabled={busy}
                  />
                  <button
                    type='button'
                    className='text-btn'
                    onClick={handleExclude}
                    disabled={busy || !exclusion.trim()}
                  >
                    <FormattedMessage
                      id='deck.discovery.add'
                      defaultMessage='Add'
                    />
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
};
