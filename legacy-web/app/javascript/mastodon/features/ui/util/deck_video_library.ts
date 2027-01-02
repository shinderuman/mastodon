export type VideoProvider = 'nico' | 'youtube';
export interface Video {
  provider: VideoProvider;
  id: string;
}
export interface VideoItem extends Video {
  title: string;
  state: 'pending' | 'played' | 'skipped';
}
export interface VideoQueue {
  items: VideoItem[];
  currentKey: string | null;
}
export type SeriesOrder = 'asc' | 'desc';
export interface VideoSeries extends VideoQueue {
  order: SeriesOrder;
  id: string;
  title: string;
  total: number;
}
export interface SeriesMetadata {
  title: string;
  total: number;
  items: { id: string; title: string }[];
}
export interface VideoLibrary {
  mode: 'playlist' | 'series';
  playlist: VideoQueue;
  series: VideoSeries[];
  activeSeriesId: string | null;
}

const nicoId = /^(?:(?:sm|so|nm|ss)\d+|\d+)$/i;
const youtubeId = /^[A-Za-z0-9_-]{11}$/;
export const videoKey = (video: Video) => `${video.provider}:${video.id}`;
export const watchUrl = (video: Video) =>
  video.provider === 'nico'
    ? `https://www.nicovideo.jp/watch/${video.id}`
    : `https://www.youtube.com/watch?v=${video.id}`;

export function parseVideo(
  value: string,
): Video | { provider: 'series'; id: string } | null {
  const text = value.trim();
  if (nicoId.test(text)) return { provider: 'nico', id: text.toLowerCase() };
  if (youtubeId.test(text)) return { provider: 'youtube', id: text };
  try {
    const url = new URL(text.includes('://') ? text : 'https://' + text);
    if (!['https:', 'http:'].includes(url.protocol)) return null;
    const host = url.hostname;
    if (
      [
        'nicovideo.jp',
        'www.nicovideo.jp',
        'sp.nicovideo.jp',
        'embed.nicovideo.jp',
      ].includes(host)
    ) {
      const series = /^\/(?:user\/\d+\/)?series\/(\d+)\/?$/.exec(url.pathname);
      if (series?.[1]) return { provider: 'series', id: series[1] };
      const id = /^\/(?:watch|shorts)\/([^/]+)\/?$/.exec(url.pathname)?.[1];
      if (id && nicoId.test(id))
        return { provider: 'nico', id: id.toLowerCase() };
    }
    if (host === 'nico.ms') {
      const id = url.pathname.slice(1).replace(/\/$/, '');
      if (nicoId.test(id)) return { provider: 'nico', id: id.toLowerCase() };
    }
    if (
      [
        'youtube.com',
        'www.youtube.com',
        'm.youtube.com',
        'youtu.be',
        'www.youtube-nocookie.com',
      ].includes(host)
    ) {
      const id =
        host === 'youtu.be'
          ? url.pathname.split('/')[1]
          : (url.searchParams.get('v') ??
            /^\/(?:shorts|live|embed)\/([^/]+)/.exec(url.pathname)?.[1]);
      if (id && youtubeId.test(id)) return { provider: 'youtube', id };
    }
  } catch {
    return null;
  }
  return null;
}

export const makeVideoItem = (video: Video, title = ''): VideoItem => ({
  ...video,
  title,
  state: 'pending',
});
const emptyQueue = (): VideoQueue => ({ items: [], currentKey: null });
export const emptyLibrary = (): VideoLibrary => ({
  mode: 'playlist',
  playlist: emptyQueue(),
  series: [],
  activeSeriesId: null,
});

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object'
    ? (value as Record<string, unknown>)
    : {};
}

function normalizeQueue(value: unknown): VideoQueue {
  const queue = object(value);
  const items = Array.isArray(queue.items)
    ? queue.items.flatMap((value: unknown) => {
        const item = object(value);
        const provider = item.provider ?? 'nico';
        const id = item.id;
        if (
          typeof id !== 'string' ||
          (provider !== 'nico' && provider !== 'youtube')
        )
          return [];
        if (!(provider === 'nico' ? nicoId : youtubeId).test(id)) return [];
        const state =
          item.state === 'played' || item.state === 'skipped'
            ? item.state
            : 'pending';
        return [
          {
            provider,
            id,
            title: typeof item.title === 'string' ? item.title : '',
            state,
          } satisfies VideoItem,
        ];
      })
    : [];
  const current =
    queue.currentKey ??
    (typeof queue.currentId === 'string' ? `nico:${queue.currentId}` : null);
  return {
    items,
    currentKey:
      typeof current === 'string' &&
      items.some((item) => videoKey(item) === current)
        ? current
        : items[0]
          ? videoKey(items[0])
          : null,
  };
}

export function normalizeLibrary(value: unknown): VideoLibrary {
  const saved = object(value);
  const rawSeries = Array.isArray(saved.series)
    ? saved.series
    : saved.series
      ? [saved.series]
      : [];
  const series = rawSeries.flatMap((value: unknown) => {
    const entry = object(value);
    if (typeof entry.id !== 'string' || !/^\d+$/.test(entry.id)) return [];
    const queue = normalizeQueue(entry);
    return [
      {
        ...queue,
        id: entry.id,
        order: entry.order === 'desc' ? ('desc' as const) : ('asc' as const),
        title: typeof entry.title === 'string' ? entry.title : entry.id,
        total:
          typeof entry.total === 'number' ? entry.total : queue.items.length,
      },
    ];
  });
  return {
    mode: saved.mode === 'series' ? 'series' : 'playlist',
    playlist: normalizeQueue(saved.playlist ?? saved),
    series,
    activeSeriesId:
      series.find((entry) => entry.id === saved.activeSeriesId)?.id ??
      series[0]?.id ??
      null,
  };
}

const storageKey = (accountId: string) =>
  `mastodon:deck-video-player:${accountId}`;
export function loadLibrary(accountId: string): VideoLibrary {
  try {
    const saved = localStorage.getItem(storageKey(accountId));
    if (saved) return normalizeLibrary(JSON.parse(saved));
    const importedBy = localStorage.getItem(
      'mastodon:deck-video-player:mock-imported',
    );
    if (!importedBy || importedBy === accountId) {
      for (const version of [3, 2, 1]) {
        const mock = localStorage.getItem(
          `nicovideo-hot-mock:playlist:v${version}`,
        );
        if (mock) {
          const library = normalizeLibrary(JSON.parse(mock));
          localStorage.setItem(storageKey(accountId), JSON.stringify(library));
          localStorage.setItem(
            'mastodon:deck-video-player:mock-imported',
            accountId,
          );
          return library;
        }
      }
    }
  } catch {
    // Storage can be unavailable in private browsing.
  }
  return emptyLibrary();
}

export function saveLibrary(accountId: string, library: VideoLibrary) {
  try {
    localStorage.setItem(storageKey(accountId), JSON.stringify(library));
  } catch {
    // Keep the session usable when storage is unavailable.
  }
}

export function activeQueue(library: VideoLibrary): VideoQueue {
  return library.mode === 'playlist'
    ? library.playlist
    : (library.series.find((series) => series.id === library.activeSeriesId) ??
        emptyQueue());
}

export function replaceQueue(
  library: VideoLibrary,
  queue: VideoQueue,
): VideoLibrary {
  return library.mode === 'playlist'
    ? { ...library, playlist: queue }
    : {
        ...library,
        series: library.series.map((series) =>
          series.id === library.activeSeriesId
            ? { ...series, ...queue }
            : series,
        ),
      };
}

export function removeSeries(library: VideoLibrary, id: string): VideoLibrary {
  const index = library.series.findIndex((series) => series.id === id);
  if (index < 0) return library;
  const series = library.series.filter((entry) => entry.id !== id);
  return {
    ...library,
    series,
    activeSeriesId:
      library.activeSeriesId === id
        ? (series[Math.min(index, series.length - 1)]?.id ?? null)
        : library.activeSeriesId,
  };
}

export function navigateQueue(
  queue: VideoQueue,
  delta: number,
  completed = false,
): VideoQueue {
  const index = queue.items.findIndex(
    (item) => videoKey(item) === queue.currentKey,
  );
  const target = queue.items[index + delta];
  return {
    items: queue.items.map((item, position) =>
      position === index &&
      (completed || (delta > 0 && target && item.state === 'pending'))
        ? { ...item, state: completed ? 'played' : 'skipped' }
        : item,
    ),
    currentKey: target ? videoKey(target) : queue.currentKey,
  };
}

// Keep the displayed queue in playback order so navigation and positions agree.
export function startSeries(
  series: VideoSeries,
  order: SeriesOrder,
): VideoSeries {
  const items =
    series.order === order ? series.items : [...series.items].reverse();
  return {
    ...series,
    order,
    items,
    currentKey: items[0] ? videoKey(items[0]) : null,
  };
}

export function mergeSeries(
  id: string,
  data: SeriesMetadata,
  previous?: VideoSeries,
): VideoSeries {
  const order = previous?.order ?? 'asc';
  const states = new Map(previous?.items.map((item) => [item.id, item.state]));
  const items = data.items.map((video) => ({
    ...makeVideoItem({ provider: 'nico', id: video.id }, video.title),
    state: states.get(video.id) ?? 'pending',
  }));
  if (!items.length) throw new Error('Empty series');
  if (order === 'desc') items.reverse();
  return {
    id,
    title: data.title,
    total: data.total,
    order,
    items,
    currentKey:
      previous?.currentKey &&
      items.some((item) => videoKey(item) === previous.currentKey)
        ? previous.currentKey
        : items[0]
          ? videoKey(items[0])
          : null,
  };
}

export function reorderSeries(
  library: VideoLibrary,
  id: string,
  target: string,
  after: boolean,
): VideoLibrary {
  if (id === target) return library;
  const series = library.series.slice();
  const entry = series.find((item) => item.id === id);
  if (!entry) return library;
  series.splice(series.indexOf(entry), 1);
  const targetIndex = series.findIndex((item) => item.id === target);
  if (targetIndex < 0) return library;
  series.splice(targetIndex + (after ? 1 : 0), 0, entry);
  return { ...library, series };
}
