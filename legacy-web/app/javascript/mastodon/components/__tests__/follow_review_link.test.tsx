import { useLocation } from 'react-router-dom';

import { accountFactoryState } from '@/testing/factories';
import { fireEvent, render, screen, waitFor } from '@/testing/rendering';

import { DeckColumnContext, DeckReviewContext } from '../../features/ui/util/deck_context';
import { LinkedDisplayName } from '../display_name';
import { StatusDisplayName } from '../status/header';

const post = vi.hoisted(() => vi.fn());
vi.mock('mastodon/api', async (importOriginal) => ({
  ...await importOriginal(),
  default: () => ({ post }),
}));
vi.mock('mastodon/initial_state', async (importOriginal) => ({
  ...await importOriginal(),
  tagDiscovery: true,
}));
vi.mock('../emoji/html', () => ({ EmojiHTML: ({ htmlString }: { htmlString: string }) => <strong>{htmlString}</strong> }));

const account = accountFactoryState({ id: '123', acct: 'artist@example.com', display_name: 'Artist' });
const deck = { uuid: 'ai', columnType: 'HASHTAG', count: 3, showSource: true, targets: [], scrollPositions: new Map<string, boolean>() };
const Location = () => <output>{useLocation().pathname}</output>;

beforeEach(() => {
  post.mockReset();
});

it('opens the followed candidate only from the post header in a split column', async () => {
  const open = vi.fn();
  post.mockResolvedValue({ data: { column_uuid: 'review-column', candidate: { id: '42', state: 'followed' } } });
  render(
    <DeckReviewContext.Provider value={open}>
      <DeckColumnContext.Provider value={deck}>
        <StatusDisplayName statusAccount={account} avatarSize={48} allowFollowReview />
        <LinkedDisplayName displayProps={{ account }} aria-label='Profile link' />
        <Location />
      </DeckColumnContext.Provider>
    </DeckReviewContext.Provider>,
  );
  fireEvent.click(screen.getByRole('link', { name: /Artist/ }));
  await waitFor(() => expect(open).toHaveBeenCalledWith({ provider: 'follow', columnUuid: 'review-column', followCandidate: { id: '42', state: 'followed' } }));
  expect(post).toHaveBeenCalledWith('/api/web/tag_discovery/locate_followed', { account_id: account.id, column_uuid: 'ai' });
  fireEvent.click(screen.getByRole('link', { name: 'Profile link' }));
  expect(screen.getByText('/@artist@example.com')).toBeTruthy();
  expect(post).toHaveBeenCalledTimes(1);
});

it('opens the ordinary profile if Follow Bot does not follow the posted account', async () => {
  const open = vi.fn();
  post.mockResolvedValue({ data: { candidate: null } });
  render(
    <DeckReviewContext.Provider value={open}>
      <DeckColumnContext.Provider value={deck}>
        <StatusDisplayName statusAccount={account} avatarSize={48} allowFollowReview />
        <Location />
      </DeckColumnContext.Provider>
    </DeckReviewContext.Provider>,
  );
  fireEvent.click(screen.getByRole('link'));
  await screen.findByText('/@artist@example.com');
  expect(open).not.toHaveBeenCalled();
});
