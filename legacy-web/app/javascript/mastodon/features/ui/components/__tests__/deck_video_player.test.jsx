import { fireEvent, render, screen, waitFor } from '@/testing/rendering';

import { DeckVideoPlayer } from '../deck_video_player';

const { get, post } = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('mastodon/api', () => ({ default: () => ({ get, post }) }));

const close = vi.fn();

vi.mock('mastodon/components/column_header', () => ({
  ColumnHeader: () => <header>Video player</header>,
}));

vi.mock('../deck_video_embed', () => ({
  // eslint-disable-next-line react/prop-types -- Only the toolbar and player lifecycle are needed here.
  DeckVideoEmbed: ({ actions }) => (
    <>
      <div className='deck-video-player__frame' data-testid='frame' />
      <div className='deck-video-player__toolbar'>{actions}</div>
    </>
  ),
}));

beforeEach(() => {
  get.mockReset().mockResolvedValue({ data: { connected: false } });
  post.mockReset().mockResolvedValue({ data: { liked: true } });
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
  const view = render(<DeckVideoPlayer accountId='owner' open wide close={close} />);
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
  view.rerender(<DeckVideoPlayer accountId='owner' open close={close} />);
  expect(queue.hidden).toBe(false);
  expect(screen.getByTestId('frame')).toBe(frame);
  view.rerender(<DeckVideoPlayer accountId='owner' open wide close={close} />);
  expect(queue.hidden).toBe(true);
  expect(screen.getByTestId('frame')).toBe(frame);
});

it('registers a like through the native Mastodon API without a link or userscript', async () => {
  render(<DeckVideoPlayer accountId='owner' open close={close} />);
  fireEvent.click(screen.getByRole('button', { name: 'Like' }));
  await waitFor(() => expect(post).toHaveBeenCalledWith('/api/web/deck_niconico/like', { video_id: 'ss123' }, { timeout: 20000 }));
  const liked = await screen.findByRole('button', { name: 'Liked' });
  expect(liked.disabled).toBe(true);
});
