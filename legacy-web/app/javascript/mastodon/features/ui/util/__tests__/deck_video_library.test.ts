import {
  activeQueue,
  loadLibrary,
  navigateQueue,
  normalizeLibrary,
  parseVideo,
  removeSeries,
  replaceQueue,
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
