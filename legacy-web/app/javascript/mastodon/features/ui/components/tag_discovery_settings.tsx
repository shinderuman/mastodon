import { useCallback, useContext, useEffect, useState } from 'react';

import { FormattedMessage } from 'react-intl';

import { showAlertForError } from 'mastodon/actions/alerts';
import api from 'mastodon/api';
import { useAppHistory } from 'mastodon/components/router';
import { useAppDispatch } from 'mastodon/store';

import { DeckReviewContext } from '../util/deck_context';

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
  review_pending_count: number;
}

const intervals = [5, 10, 15, 30, 60];

export const TagDiscoveryConfiguration: React.FC<{
  columnUuid: string;
  onSaved: () => void;
}> = ({ columnUuid, onSaved }) => {
  const dispatch = useAppDispatch();
  const path = `/api/web/tag_discovery/${encodeURIComponent(columnUuid)}`;
  const [config, setConfig] = useState<DiscoveryConfig | null>(null);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [host, setHost] = useState('');
  const [tags, setTags] = useState('');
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
      onSaved();
    } catch (error) {
      dispatch(showAlertForError(error));
    } finally {
      setBusy(false);
    }
  }, [busy, config, dispatch, onSaved, path, tags]);

  const handleSave = useCallback(() => {
    void save();
  }, [save]);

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
          defaultMessage='Discover follow candidates'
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
        </>
      )}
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
              <small className='deck-discovery-error' title={source.last_error}>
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
      {config.enabled && (
        <>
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
              defaultMessage='Only posts with images or OurtAI artwork links'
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
    </div>
  );
};

export const TagDiscoverySettings: React.FC<{
  columnUuid: string;
  onPendingCountChange?: (count: number | undefined) => void;
}> = ({ columnUuid, onPendingCountChange }) => {
  const history = useAppHistory();
  const openDeckReview = useContext(DeckReviewContext);
  const [config, setConfig] = useState<DiscoveryConfig>();
  const path = `/api/web/tag_discovery/${encodeURIComponent(columnUuid)}`;

  useEffect(() => {
    const controller = new AbortController();
    const refresh = async () => {
      try {
        const { data } = await api().get<DiscoveryConfig>(path, {
          signal: controller.signal,
        });
        if (!controller.signal.aborted) {
          setConfig(data);
          onPendingCountChange?.(
            data.saved ? data.review_pending_count : undefined,
          );
        }
      } catch {
        if (!controller.signal.aborted) onPendingCountChange?.(undefined);
        // The management screen can load the configuration directly.
      }
    };
    void refresh();
    const timer = window.setInterval(() => void refresh(), 60_000);
    return () => {
      controller.abort();
      window.clearInterval(timer);
    };
  }, [onPendingCountChange, path]);

  const open = useCallback(() => {
    const initialSection = config?.saved ? undefined : 'settings';
    if (openDeckReview) {
      openDeckReview({
        columnUuid,
        provider: 'follow',
        initialSection,
        initialTab: 'pending',
      });
    } else {
      history.push(
        `/tag_discovery/${encodeURIComponent(columnUuid)}/candidates?state=pending${initialSection ? '&section=settings' : ''}`,
      );
    }
  }, [columnUuid, config?.saved, history, openDeckReview]);

  return (
    <div className='deck-column-settings'>
      <button
        type='button'
        className='button private-bluesky-review-link'
        onClick={open}
      >
        <FormattedMessage
          id='deck.management.open'
          defaultMessage='Open feed management'
        />
      </button>
    </div>
  );
};
