import { fireEvent, render, screen } from '@/testing/rendering';

import { DeckVideoPlayer } from '../deck_video_player';

vi.mock('mastodon/components/column_header', () => ({
  ColumnHeader: () => <header>Video player</header>,
}));

vi.mock('../deck_video_embed', () => ({
  // eslint-disable-next-line react/prop-types -- Only the toolbar and player lifecycle are needed here.
  DeckVideoEmbed: ({ actions }) => <>
    <div className='deck-video-player__frame' data-testid='frame' />
    <div className='deck-video-player__toolbar'>{actions}</div>
  </>,
}));

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('mastodon:deck-video-player:owner', JSON.stringify({
    mode: 'playlist',
    playlist: {
      items: [{ provider: 'nico', id: 'ss123', title: 'Example short', state: 'pending' }],
      currentKey: 'nico:ss123',
    },
    series: [],
    activeSeriesId: null,
  }));
});

it('shows the queue in wide mode and lets the user hide it without remounting playback', () => {
  const view = render(<DeckVideoPlayer accountId='owner' open wide close={() => {}} />);
  const frame = screen.getByTestId('frame');
  const queue = document.getElementById('deck-video-player-queue');
  const toggle = screen.getByRole('button', { name: 'Queue' });
  expect(queue.hidden).toBe(true);
  expect(queue.parentElement).toBe(frame.parentElement);
  fireEvent.click(toggle);
  expect(queue.hidden).toBe(false);
  const input = screen.getByRole('textbox', { name: 'Video or series URL' });
  fireEvent.change(input, { target: { value: 'https://www.nicovideo.jp/watch/sm456' } });
  fireEvent.click(toggle);
  expect(queue.hidden).toBe(true);
  expect(screen.getByTestId('frame')).toBe(frame);
  fireEvent.click(toggle);
  expect(queue.hidden).toBe(false);
  expect(screen.getByRole('textbox', { name: 'Video or series URL' }).value).toBe('https://www.nicovideo.jp/watch/sm456');
  view.rerender(<DeckVideoPlayer accountId='owner' open close={() => {}} />);
  expect(queue.hidden).toBe(false);
  expect(screen.getByTestId('frame')).toBe(frame);
  view.rerender(<DeckVideoPlayer accountId='owner' open wide close={() => {}} />);
  expect(queue.hidden).toBe(true);
  expect(screen.getByTestId('frame')).toBe(frame);
});

it('exposes the current Niconico video ID for the like userscript', () => {
  render(<DeckVideoPlayer accountId='owner' open close={() => {}} />);
  const like = screen.getByRole('link', { name: 'Like' });
  expect(like.getAttribute('data-deck-nico-like')).toBe('ss123');
  expect(like.getAttribute('href')).toBe('https://www.nicovideo.jp/watch/ss123');
});
