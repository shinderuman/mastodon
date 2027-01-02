/* eslint-disable react/jsx-no-bind -- Queue row handlers bind each video or series identifier. */
import { useCallback, useEffect, useRef, useState } from 'react';

import { FormattedMessage, useIntl } from 'react-intl';

import { isAxiosError } from 'axios';

import api from 'mastodon/api';
import { ColumnHeader } from 'mastodon/components/column_header';

import type {
  Video,
  VideoItem,
  VideoLibrary,
  SeriesMetadata,
  SeriesOrder,
} from '../util/deck_video_library';
import {
  activeQueue,
  loadLibrary,
  makeVideoItem,
  mergeSeries,
  navigateQueue,
  parseVideo,
  removeSeries,
  reorderSeries,
  replaceQueue,
  saveLibrary,
  startSeries,
  videoKey,
  watchUrl,
} from '../util/deck_video_library';

import { DeckVideoEmbed } from './deck_video_embed';

export const DeckVideoPlayer: React.FC<{
  accountId: string;
  open: boolean;
  wide?: boolean;
  close: () => void;
}> = ({ accountId, open, wide, close }) => {
  const intl = useIntl();
  const [library, setLibrary] = useState(() => loadLibrary(accountId));
  const latest = useRef(library);
  const [serial, setSerial] = useState(0);
  const [autoplay, setAutoplay] = useState(false);
  const [input, setInput] = useState('');
  const [error, setError] = useState('');
  const [nicoConnected, setNicoConnected] = useState(false);
  const [nicoPairing, setNicoPairing] = useState(false);
  const [nicoAuthError, setNicoAuthError] = useState(false);
  const [nicoLikes, setNicoLikes] = useState<
    Record<string, 'pending' | 'liked' | 'error' | 'auth'>
  >({});
  const pendingLikes = useRef(new Set<string>());
  const refreshNicoConnection = useCallback(() => {
    void api()
      .get<{ connected: boolean }>('/api/web/deck_niconico')
      .then(({ data }) => {
        setNicoConnected(data.connected);
      })
      .catch(() => undefined);
  }, []);
  useEffect(() => {
    if (!open) return;
    refreshNicoConnection();
    window.addEventListener('focus', refreshNicoConnection);
    return () => {
      window.removeEventListener('focus', refreshNicoConnection);
    };
  }, [open, refreshNicoConnection]);
  const pairNico = async () => {
    setNicoAuthError(false);
    const popup = window.open('about:blank', '_blank');
    if (!popup) {
      setNicoAuthError(true);
      return;
    }
    popup.opener = null;
    setNicoPairing(true);
    try {
      const { data } = await api().post<{ pairing_token: string }>(
        '/api/web/deck_niconico/pair',
      );
      const url = new URL('https://www.nicovideo.jp/my');
      url.hash = `mastodon-nico-auth=${data.pairing_token}`;
      popup.location.replace(url.href);
      setNicoLikes({});
    } catch {
      popup.close();
      setNicoAuthError(true);
    } finally {
      setNicoPairing(false);
    }
  };
  const disconnectNico = async () => {
    try {
      await api().delete('/api/web/deck_niconico');
      setNicoConnected(false);
      setNicoLikes({});
      setNicoAuthError(false);
    } catch {
      setNicoAuthError(true);
    }
  };
  const likeNico = async (id: string) => {
    if (pendingLikes.current.has(id) || nicoLikes[id] === 'liked') return;
    pendingLikes.current.add(id);
    setNicoLikes((previous) => ({ ...previous, [id]: 'pending' }));
    try {
      await api().post(
        '/api/web/deck_niconico/like',
        { video_id: id },
        { timeout: 20000 },
      );
      setNicoConnected(true);
      setNicoLikes((previous) => ({ ...previous, [id]: 'liked' }));
    } catch (failure) {
      const code = isAxiosError<{ error?: string }>(failure)
        ? failure.response?.data.error
        : undefined;
      const auth = code === 'not_connected' || code === 'invalid_session';
      if (auth) setNicoConnected(false);
      setNicoLikes((previous) => ({
        ...previous,
        [id]: auth ? 'auth' : 'error',
      }));
    } finally {
      pendingLikes.current.delete(id);
    }
  };
  const [seriesRequest, setSeriesRequest] = useState<'add' | 'refresh' | null>(
    null,
  );
  const loading = seriesRequest !== null;
  const [menuOpen, setMenuOpen] = useState(false);
  const [queueOpen, setQueueOpen] = useState(false);
  const menu = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!wide || !open) {
      setQueueOpen(false);
      setMenuOpen(false);
    }
  }, [wide, open]);
  const dragging = useRef<string | null>(null);
  const draggingSeries = useRef<string | null>(null);
  const attemptedTitles = useRef(new Set<string>());
  const titleLoading = useRef(false);
  const queue = activeQueue(library);
  const currentIndex = queue.items.findIndex(
    (item) => videoKey(item) === queue.currentKey,
  );
  const current = queue.items[currentIndex];
  const series = library.series.find(
    (entry) => entry.id === library.activeSeriesId,
  );

  const update = useCallback(
    (next: VideoLibrary) => {
      latest.current = next;
      setLibrary(next);
      saveLibrary(accountId, next);
    },
    [accountId],
  );
  const reload = (play: boolean) => {
    setAutoplay(play);
    setSerial((value) => value + 1);
  };
  const select = (key: string) => {
    const state = latest.current;
    update(replaceQueue(state, { ...activeQueue(state), currentKey: key }));
    reload(true);
  };
  const navigate = (delta: number, completed = false) => {
    const state = latest.current;
    const before = activeQueue(state);
    const next = navigateQueue(before, delta, completed);
    update(replaceQueue(state, next));
    if (next.currentKey !== before.currentKey) reload(true);
  };
  const selectMode = (mode: VideoLibrary['mode']) => {
    if (latest.current.mode === mode) return;
    update({ ...latest.current, mode });
    setMenuOpen(false);
    reload(false);
  };
  const selectSeries = (id: string) => {
    if (latest.current.activeSeriesId !== id) {
      update({ ...latest.current, mode: 'series', activeSeriesId: id });
      reload(false);
    }
    setMenuOpen(false);
  };
  const deleteSeries = (id: string) => {
    const previous = latest.current;
    const next = removeSeries(previous, id);
    update(next);
    if (previous.activeSeriesId !== next.activeSeriesId) reload(false);
    if (!next.series.length) setMenuOpen(false);
  };
  const rememberTitle = useCallback(
    (video: Video, title: string) => {
      const state = latest.current;
      const changeItems = (items: VideoItem[]) =>
        items.map((item) =>
          videoKey(item) === videoKey(video) ? { ...item, title } : item,
        );
      update({
        ...state,
        playlist: {
          ...state.playlist,
          items: changeItems(state.playlist.items),
        },
        series: state.series.map((entry) => ({
          ...entry,
          items: changeItems(entry.items),
        })),
      });
    },
    [update],
  );

  useEffect(() => {
    if (!menuOpen) return;
    const dismiss = (event: PointerEvent) => {
      if (event.target instanceof Node && !menu.current?.contains(event.target))
        setMenuOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', dismiss);
      document.removeEventListener('keydown', escape);
    };
  }, [menuOpen]);

  useEffect(() => {
    if (!open || titleLoading.current) return;
    const missing = [
      ...library.playlist.items,
      ...library.series.flatMap((entry) => entry.items),
    ].find(
      (video) => !video.title && !attemptedTitles.current.has(videoKey(video)),
    );
    if (!missing) return;
    attemptedTitles.current.add(videoKey(missing));
    titleLoading.current = true;
    // Resolve metadata one request at a time, including when several URLs are added together.
    void api()
      .get<{ title: string }>(
        `/api/web/deck_video_metadata/${missing.provider}/${missing.id}`,
        { timeout: 20000 },
      )
      .then(({ data }) => {
        rememberTitle(missing, data.title);
      })
      .catch(() => undefined)
      .finally(() => {
        titleLoading.current = false;
        update({ ...latest.current });
      });
  }, [library, open, rememberTitle, update]);

  const playSeries = (order: SeriesOrder) => {
    const state = latest.current;
    const selected = state.series.find(
      (entry) => entry.id === state.activeSeriesId,
    );
    if (!selected?.items.length) return;
    update({
      ...state,
      series: state.series.map((entry) =>
        entry.id === selected.id ? startSeries(entry, order) : entry,
      ),
    });
    reload(true);
  };

  const retrieveSeries = async (id: string, refresh: boolean) => {
    if (loading) return;
    setSeriesRequest(refresh ? 'refresh' : 'add');
    setError('');
    try {
      const { data } = await api().get<SeriesMetadata>(
        `/api/web/deck_video_metadata/series/${id}`,
        { timeout: 60000, params: refresh ? { refresh: true } : undefined },
      );
      const state = latest.current;
      const previous = state.series.find((entry) => entry.id === id);
      // The user can delete or switch away from the series during a refresh.
      if (refresh && !previous) return;
      const next = mergeSeries(id, data, previous);
      const series = previous
        ? state.series.map((entry) => (entry.id === id ? next : entry))
        : [...state.series, next];
      if (refresh) {
        update({ ...state, series });
        if (
          state.mode === 'series' &&
          state.activeSeriesId === id &&
          previous?.currentKey !== next.currentKey
        )
          reload(false);
      } else {
        update({ ...state, mode: 'series', activeSeriesId: id, series });
        reload(false);
        setInput('');
        setMenuOpen(false);
      }
    } catch {
      setError(
        intl.formatMessage({
          id: 'deck.video.series_error',
          defaultMessage: 'Could not retrieve the series.',
        }),
      );
    } finally {
      setSeriesRequest(null);
    }
  };

  const add = async (event: React.FormEvent) => {
    event.preventDefault();
    if (loading) return;
    const parsed = input.trim().split(/\s+/).map(parseVideo);
    const videos = parsed.filter(
      (video): video is Video => !!video && video.provider !== 'series',
    );
    const first = parsed[0];
    setError('');
    if (
      !first ||
      parsed.some((video) => !video) ||
      (videos.length !== parsed.length &&
        !(parsed.length === 1 && first.provider === 'series'))
    ) {
      setError(
        intl.formatMessage({
          id: 'deck.video.invalid',
          defaultMessage: 'Enter video URLs or one Niconico series URL.',
        }),
      );
      return;
    }
    if (first.provider === 'series') {
      await retrieveSeries(first.id, false);
      return;
    }
    const state = latest.current;
    const items = [...state.playlist.items];
    for (const video of videos)
      if (!items.some((item) => videoKey(item) === videoKey(video)))
        items.push(makeVideoItem(video));
    update({
      ...state,
      mode: 'playlist',
      playlist: {
        items,
        currentKey:
          state.playlist.currentKey ?? (videos[0] ? videoKey(videos[0]) : null),
      },
    });
    if (state.mode !== 'playlist' || !state.playlist.currentKey) reload(false);
    setInput('');
  };
  const removeVideo = (key: string) => {
    const state = latest.current;
    if (state.playlist.currentKey === key) return;
    update({
      ...state,
      playlist: {
        ...state.playlist,
        items: state.playlist.items.filter((item) => videoKey(item) !== key),
      },
    });
  };
  const drop = (target: string, after: boolean) => {
    const key = dragging.current;
    dragging.current = null;
    const state = latest.current;
    const items = state.playlist.items.slice();
    const item = items.find((entry) => videoKey(entry) === key);
    if (!item || key === target) return;
    items.splice(items.indexOf(item), 1);
    const index = items.findIndex((entry) => videoKey(entry) === target);
    if (index < 0) return;
    items.splice(index + (after ? 1 : 0), 0, item);
    update({ ...state, playlist: { ...state.playlist, items } });
  };

  const actions = (
    <>
      <div className='deck-video-player__spacer' />
      {wide && (
        <button
          type='button'
          aria-expanded={queueOpen}
          aria-controls='deck-video-player-queue'
          onClick={() => {
            setQueueOpen((value) => !value);
            setMenuOpen(false);
          }}
        >
          <FormattedMessage id='deck.video.queue' defaultMessage='Queue' />
        </button>
      )}
      {current && (
        <>
          <a href={watchUrl(current)} target='_blank' rel='noopener noreferrer'>
            <FormattedMessage
              id='deck.video.original'
              defaultMessage='Original'
            />
          </a>
          {current.provider === 'nico' ? (
            <>
              <button
                type='button'
                data-nico-like-state={nicoLikes[current.id]}
                disabled={
                  nicoLikes[current.id] === 'pending' ||
                  nicoLikes[current.id] === 'liked'
                }
                onClick={() => {
                  void likeNico(current.id);
                }}
              >
                {nicoLikes[current.id] === 'liked' ? (
                  <FormattedMessage
                    id='deck.video.liked'
                    defaultMessage='Liked'
                  />
                ) : nicoLikes[current.id] === 'pending' ? (
                  <FormattedMessage
                    id='deck.video.liking'
                    defaultMessage='Liking…'
                  />
                ) : nicoLikes[current.id] === 'auth' ? (
                  <FormattedMessage
                    id='deck.video.like_auth'
                    defaultMessage='Authentication required'
                  />
                ) : nicoLikes[current.id] === 'error' ? (
                  <FormattedMessage
                    id='deck.video.like_error'
                    defaultMessage='Like failed'
                  />
                ) : (
                  <FormattedMessage
                    id='deck.video.like'
                    defaultMessage='Like'
                  />
                )}
              </button>
              <button
                type='button'
                disabled={nicoPairing}
                title={intl.formatMessage(
                  nicoConnected
                    ? {
                        id: 'deck.video.nico_connected',
                        defaultMessage: 'Niconico connected',
                      }
                    : {
                        id: 'deck.video.nico_disconnected',
                        defaultMessage: 'Niconico not connected',
                      },
                )}
                onClick={() => {
                  void pairNico();
                }}
              >
                {nicoAuthError ? (
                  <FormattedMessage
                    id='deck.video.nico_auth_error'
                    defaultMessage='Retry authentication'
                  />
                ) : (
                  <FormattedMessage
                    id='deck.video.nico_auth'
                    defaultMessage='Update authentication'
                  />
                )}
              </button>
              {nicoConnected && (
                <button
                  type='button'
                  onClick={() => {
                    void disconnectNico();
                  }}
                >
                  <FormattedMessage
                    id='deck.video.nico_disconnect'
                    defaultMessage='Disconnect'
                  />
                </button>
              )}
            </>
          ) : (
            <a
              href={watchUrl(current)}
              target='_blank'
              rel='noopener noreferrer'
            >
              <FormattedMessage id='deck.video.like' defaultMessage='Like' />
            </a>
          )}
          {current.provider === 'nico' && (
            <button
              type='button'
              onClick={() =>
                window.open(
                  `https://nicoad.nicovideo.jp/video/publish/${current.id}`,
                  'nicoad',
                  'popup,width=470,height=710,resizable=yes,scrollbars=yes,noopener',
                )
              }
            >
              <FormattedMessage id='deck.video.ad' defaultMessage='Nico Ad' />
            </button>
          )}
        </>
      )}
      <button
        type='button'
        disabled={currentIndex <= 0}
        onClick={() => {
          navigate(-1);
        }}
      >
        <FormattedMessage id='deck.video.previous' defaultMessage='Previous' />
      </button>
      <span>
        {currentIndex + 1} / {queue.items.length}
      </span>
      <button
        type='button'
        disabled={currentIndex < 0 || currentIndex >= queue.items.length - 1}
        onClick={() => {
          navigate(1);
        }}
      >
        <FormattedMessage id='deck.video.next' defaultMessage='Next' />
      </button>
    </>
  );
  return (
    <div
      className={`column deck-video-player${wide ? ' deck-video-player--wide' : ''}`}
      hidden={!open}
    >
      <ColumnHeader
        title={
          <FormattedMessage
            id='deck.video.title'
            defaultMessage='Video player'
          />
        }
        showBackButton
        onClose={close}
        multiColumn
      />
      <div className='deck-video-player__body'>
        {current ? (
          <DeckVideoEmbed
            key={`${serial}:${videoKey(current)}`}
            video={current}
            serial={serial}
            autoplay={autoplay}
            onTitle={(title) => {
              rememberTitle(current, title);
            }}
            onEnd={() => {
              navigate(1, true);
            }}
            actions={actions}
          />
        ) : (
          <>
            <div className='deck-video-player__placeholder'>
              <FormattedMessage
                id='deck.video.empty'
                defaultMessage='Add a video URL to begin.'
              />
            </div>
            <div className='deck-video-player__toolbar'>{actions}</div>
          </>
        )}
        <div
          id='deck-video-player-queue'
          className='deck-video-player__queue'
          hidden={wide && !queueOpen}
        >
          <form
            className='deck-video-player__form'
            onSubmit={(event) => {
              void add(event);
            }}
          >
            <button
              type='button'
              aria-pressed={library.mode === 'playlist'}
              onClick={() => {
                selectMode('playlist');
              }}
            >
              <FormattedMessage
                id='deck.video.playlist'
                defaultMessage='Playlist'
              />
            </button>
            <button
              type='button'
              aria-pressed={library.mode === 'series'}
              onClick={() => {
                selectMode('series');
              }}
            >
              <FormattedMessage
                id='deck.video.series'
                defaultMessage='Series'
              />
            </button>
            <textarea
              rows={1}
              spellCheck={false}
              autoComplete='off'
              onKeyDown={(event) => {
                if (
                  event.key === 'Enter' &&
                  !event.shiftKey &&
                  !event.nativeEvent.isComposing
                ) {
                  event.preventDefault();
                  event.currentTarget.form?.requestSubmit();
                }
              }}
              aria-label={intl.formatMessage({
                id: 'deck.video.url',
                defaultMessage: 'Video or series URL',
              })}
              placeholder={intl.formatMessage({
                id: 'deck.video.url',
                defaultMessage: 'Video or series URL',
              })}
              value={input}
              onChange={(event) => {
                setInput(event.target.value);
              }}
            />
            <button type='submit' disabled={loading || !input.trim()}>
              {seriesRequest === 'add' ? (
                <FormattedMessage
                  id='deck.video.loading'
                  defaultMessage='Loading…'
                />
              ) : (
                <FormattedMessage id='deck.video.add' defaultMessage='Add' />
              )}
            </button>
          </form>
          {error && (
            <div role='alert' className='deck-video-player__error'>
              {error}
            </div>
          )}
          {library.mode === 'series' && (
            <div className='deck-video-player__series' ref={menu}>
              <button
                type='button'
                aria-expanded={menuOpen}
                disabled={!library.series.length}
                onClick={() => {
                  setMenuOpen((value) => !value);
                }}
              >
                <span>
                  {series?.title ?? (
                    <FormattedMessage
                      id='deck.video.no_series'
                      defaultMessage='No series registered'
                    />
                  )}
                </span>
                {series && (
                  <span>
                    {series.items.length < series.total ? (
                      <FormattedMessage
                        id='deck.video.partial'
                        defaultMessage='{loaded} / {total} retrieved'
                        values={{
                          loaded: series.items.length,
                          total: series.total,
                        }}
                      />
                    ) : (
                      `${series.items.length}`
                    )}{' '}
                    ▾
                  </span>
                )}
              </button>
              <button
                type='button'
                disabled={!series || loading}
                onClick={() => {
                  if (series) void retrieveSeries(series.id, true);
                }}
              >
                {seriesRequest === 'refresh' ? (
                  <FormattedMessage
                    id='deck.video.loading'
                    defaultMessage='Loading…'
                  />
                ) : (
                  <FormattedMessage
                    id='deck.video.series_refresh'
                    defaultMessage='Reload series'
                  />
                )}
              </button>
              <button
                type='button'
                disabled={!series?.items.length}
                aria-pressed={series?.order === 'asc'}
                onClick={() => {
                  playSeries('asc');
                }}
              >
                <FormattedMessage
                  id='deck.video.series_ascending'
                  defaultMessage='Play from start (ascending)'
                />
              </button>
              <button
                type='button'
                disabled={!series?.items.length}
                aria-pressed={series?.order === 'desc'}
                onClick={() => {
                  playSeries('desc');
                }}
              >
                <FormattedMessage
                  id='deck.video.series_descending'
                  defaultMessage='Play from end (descending)'
                />
              </button>
              {menuOpen && (
                <div className='deck-video-player__series-menu'>
                  {library.series.map((entry) => (
                    <div
                      key={entry.id}
                      className='deck-video-player__series-row'
                      draggable
                      onDragStart={(event) => {
                        draggingSeries.current = entry.id;
                        event.dataTransfer.effectAllowed = 'move';
                        event.dataTransfer.setData('text/plain', entry.id);
                      }}
                      onDragEnd={() => {
                        draggingSeries.current = null;
                      }}
                      onDragOver={(event) => {
                        if (draggingSeries.current) event.preventDefault();
                      }}
                      onDrop={(event) => {
                        const id = draggingSeries.current;
                        if (!id) return;
                        event.preventDefault();
                        draggingSeries.current = null;
                        const bounds =
                          event.currentTarget.getBoundingClientRect();
                        update(
                          reorderSeries(
                            latest.current,
                            id,
                            entry.id,
                            event.clientY > bounds.top + bounds.height / 2,
                          ),
                        );
                      }}
                    >
                      <span className='deck-video-player__drag' aria-hidden>
                        ⠿
                      </span>
                      <button
                        type='button'
                        aria-pressed={entry.id === library.activeSeriesId}
                        onClick={() => {
                          selectSeries(entry.id);
                        }}
                      >
                        <span>{entry.title}</span>
                        <span>
                          {entry.items.findIndex(
                            (item) => videoKey(item) === entry.currentKey,
                          ) + 1}{' '}
                          / {entry.total}
                        </span>
                      </button>
                      <button
                        type='button'
                        onClick={() => {
                          deleteSeries(entry.id);
                        }}
                      >
                        <FormattedMessage
                          id='deck.video.delete'
                          defaultMessage='Delete'
                        />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
          <ol className='deck-video-player__list'>
            {queue.items.map((item, index) => {
              const key = videoKey(item);
              const selected = key === queue.currentKey;
              return (
                <li
                  key={key}
                  className={selected ? 'selected' : undefined}
                  draggable={library.mode === 'playlist'}
                  onDragStart={(event) => {
                    dragging.current = key;
                    event.dataTransfer.effectAllowed = 'move';
                    event.dataTransfer.setData('text/plain', key);
                  }}
                  onDragEnd={() => {
                    dragging.current = null;
                  }}
                  onDragOver={(event) => {
                    if (dragging.current && library.mode === 'playlist')
                      event.preventDefault();
                  }}
                  onDrop={(event) => {
                    if (!dragging.current || library.mode !== 'playlist')
                      return;
                    event.preventDefault();
                    const rect = event.currentTarget.getBoundingClientRect();
                    drop(key, event.clientY > rect.top + rect.height / 2);
                  }}
                >
                  {library.mode === 'playlist' && (
                    <span className='deck-video-player__drag' aria-hidden>
                      ⠿
                    </span>
                  )}
                  <span className='deck-video-player__ordinal'>
                    {index + 1}
                  </span>
                  <span className='deck-video-player__provider'>
                    {item.provider === 'nico' ? 'Nico' : 'YT'}
                  </span>
                  <button
                    type='button'
                    className='deck-video-player__item-title'
                    title={item.title || item.id}
                    aria-current={selected ? 'true' : undefined}
                    onClick={() => {
                      select(key);
                    }}
                  >
                    {item.title || item.id}
                  </button>
                  {item.state === 'played' && (
                    <span className='deck-video-player__item-state'>
                      <FormattedMessage
                        id='deck.video.played'
                        defaultMessage='Played'
                      />
                    </span>
                  )}
                  {item.state === 'skipped' && (
                    <span className='deck-video-player__item-state'>
                      <FormattedMessage
                        id='deck.video.skipped'
                        defaultMessage='Skipped'
                      />
                    </span>
                  )}
                  <span className='deck-video-player__id'>{item.id}</span>
                  {library.mode === 'playlist' && (
                    <button
                      type='button'
                      disabled={selected}
                      onClick={() => {
                        removeVideo(key);
                      }}
                      aria-label={intl.formatMessage({
                        id: 'deck.video.delete',
                        defaultMessage: 'Delete',
                      })}
                    >
                      ×
                    </button>
                  )}
                </li>
              );
            })}
          </ol>
        </div>
      </div>
    </div>
  );
};
