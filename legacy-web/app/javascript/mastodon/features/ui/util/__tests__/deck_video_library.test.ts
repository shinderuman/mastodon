import {
  activeQueue,
  loadLibrary,
  mergeSeries,
  navigateQueue,
  normalizeLibrary,
  parseVideo,
  removeSeries,
  reorderSeries,
  replaceQueue,
  startSeries,
  videoKey,
} from '../deck_video_library';

describe('deck video library', () => {
  const data = {
    mode: 'series',
    playlist: {
      items: [
        {
          provider: 'youtube',
          id: 'abcdefghijk',
          title: 'Video',
          state: 'played',
        },
      ],
      currentKey: 'youtube:abcdefghijk',
    },
    series: [
      {
        id: '1',
        title: 'One',
        items: [{ id: 'sm1' }, { id: 'sm2' }],
        currentKey: 'nico:sm1',
      },
      {
        id: '2',
        title: 'Two',
        items: [{ id: 'sm3' }, { id: 'sm4' }],
        currentKey: 'nico:sm4',
      },
    ],
    activeSeriesId: '1',
  };

  it('parses supported public video and series links', () => {
    expect(parseVideo('https://nico.ms/sm123')).toEqual({
      provider: 'nico',
      id: 'sm123',
    });
    expect(parseVideo('https://www.nicovideo.jp/user/12/series/345')).toEqual({
      provider: 'series',
      id: '345',
    });
    expect(parseVideo('https://www.nicovideo.jp/shorts/ss123')).toEqual({
      provider: 'nico',
      id: 'ss123',
    });
    expect(parseVideo('https://youtu.be/abcdefghijk')).toEqual({
      provider: 'youtube',
      id: 'abcdefghijk',
    });
    expect(
      parseVideo('https://youtube.com.evil.example/watch?v=abcdefghijk'),
    ).toBeNull();
  });

  it('keeps queue progress independent and preserves completed items', () => {
    let library = normalizeLibrary(data);
    library = replaceQueue(
      library,
      navigateQueue(activeQueue(library), 1, true),
    );
    expect(library.series[0]?.items[0]?.state).toBe('played');
    expect(library.series[0]?.currentKey).toBe('nico:sm2');
    expect(library.series[1]?.currentKey).toBe('nico:sm4');
    expect(library.playlist.items[0]?.state).toBe('played');
    library = removeSeries(library, '1');
    expect(library.activeSeriesId).toBe('2');
    expect(activeQueue(library).items.map(videoKey)).toEqual([
      'nico:sm3',
      'nico:sm4',
    ]);
    library = removeSeries(library, '2');
    expect(activeQueue(library).items).toEqual([]);
    expect(library.playlist.items).toHaveLength(1);
  });

  it('starts in either direction and advances in the selected series order', () => {
    const initial = normalizeLibrary(data).series[0];
    if (!initial) throw new Error('Missing test series');
    expect(initial.order).toBe('asc');
    const descending = startSeries(initial, 'desc');
    expect(descending.items.map(videoKey)).toEqual(['nico:sm2', 'nico:sm1']);
    expect(descending.currentKey).toBe('nico:sm2');
    expect(navigateQueue(descending, 1, true).currentKey).toBe('nico:sm1');
    expect(startSeries(descending, 'asc').currentKey).toBe('nico:sm1');
    expect(
      normalizeLibrary({ ...data, series: [descending] }).series[0]?.order,
    ).toBe('desc');
  });

  it('refreshes a descending series without losing the current position or playback history', () => {
    const initial = normalizeLibrary(data).series[0];
    if (!initial) throw new Error('Missing test series');
    const descending = startSeries(initial, 'desc');
    const previous = { ...descending, ...navigateQueue(descending, 1, true) };
    const refreshed = mergeSeries(
      '1',
      {
        title: 'Updated',
        total: 3,
        items: [
          { id: 'sm1', title: 'One' },
          { id: 'sm2', title: 'Two' },
          { id: 'ss3', title: 'Three' },
        ],
      },
      previous,
    );
    expect(refreshed.items.map(videoKey)).toEqual([
      'nico:ss3',
      'nico:sm2',
      'nico:sm1',
    ]);
    expect(refreshed.items[1]?.state).toBe('played');
    expect(refreshed.currentKey).toBe('nico:sm1');
    expect(refreshed.title).toBe('Updated');
    expect(refreshed.order).toBe('desc');
    expect(
      normalizeLibrary({ ...data, series: [refreshed] }).series[0]?.items[0]
        ?.id,
    ).toBe('ss3');
  });

  it('reorders registered series while preserving the selected series and its progress', () => {
    const library = normalizeLibrary(data);
    const reordered = reorderSeries(library, '2', '1', false);
    expect(reordered.series.map((series) => series.id)).toEqual(['2', '1']);
    expect(reordered.activeSeriesId).toBe('1');
    expect(activeQueue(reordered).currentKey).toBe('nico:sm1');
    expect(reordered.series[0]?.currentKey).toBe('nico:sm4');
  });

  it('imports existing mock data once and keeps the next account separate', () => {
    localStorage.clear();
    localStorage.setItem(
      'nicovideo-hot-mock:playlist:v3',
      JSON.stringify(data),
    );
    expect(loadLibrary('owner').series).toHaveLength(2);
    expect(loadLibrary('other').series).toEqual([]);
    expect(loadLibrary('owner').activeSeriesId).toBe('1');
    localStorage.clear();
  });
});
