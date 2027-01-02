import { configureStore } from '@reduxjs/toolkit';
import { Provider } from 'react-redux';
import { fromJS } from 'immutable';

import { fireEvent, render, screen, waitFor } from '@/testing/rendering';

import { PrivateBlueskySettings } from 'mastodon/features/ui/components/private_bluesky_settings';
import { TagDiscoverySettings } from 'mastodon/features/ui/components/tag_discovery_settings';
import { DeckReviewContext } from 'mastodon/features/ui/util/deck_context';
import PrivateBlueskyCandidates from '../index';

const requests = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn(), unhide: vi.fn() }));

vi.mock('mastodon/api', async (importOriginal) => ({
  ...await importOriginal(),
  default: () => requests,
}));
vi.mock('mastodon/initial_state', async (importOriginal) => ({
  ...await importOriginal(),
  privateBlueskyFeed: true,
  tagDiscovery: true,
}));
vi.mock('mastodon/actions/private_bluesky', async (importOriginal) => ({
  ...await importOriginal(),
  fetchPrivateBlueskyPosts: () => ({ type: 'TEST_REFRESH' }),
  setPrivateBlueskyPostHidden: (id, hidden) => async () => requests.unhide(id, hidden),
}));
vi.mock('mastodon/components/column_header', () => ({
  // eslint-disable-next-line react/prop-types -- The mock only displays the supplied title.
  ColumnHeader: ({ title }) => <header>{title}</header>,
}));
vi.mock('@unhead/react/helmet', () => ({ Helmet: () => null }));

const configPath = '/api/web/tag_discovery/test-column';
const blueskyPath = '/api/web/private_bluesky';
const record = { id: '20', acct: 'artist@example.com', display_name: 'Artist', profile_url: 'https://example.com/@artist', followed_at: '2026-12-30T12:00:00Z', updated_at: '2026-12-30T12:00:00Z', excluded: false };
const reviewPage = items => ({ items, counts: { pending: 0, deferred: 0, followed: items.length, excluded: 0 }, tier_counts: { deferred: {}, excluded: {} }, total: items.length, next_offset: null, collecting: false, background_sampling: false });

beforeEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
  HTMLElement.prototype.scrollTo = vi.fn();
  requests.get.mockImplementation(async (path, options) => {
    if (path === '/api/web/tag_discovery') return { data: { items: [{ column_uuid:'test-column', tag:'StabilityAI', follow_account:'follow_bot' }] } };
    if (path === `${configPath}/history`) return { data: { items:[record], next_id: null } };
    if (path === `${configPath}/exclusions`) return { data: { items:[{ ...record, excluded: true, review_tier: 1 }], next_id:null } };
    if (path === `${blueskyPath}/hidden`) return { data: { items:[{ id:'private-bluesky-4', handle:'artist.bsky.social', text:'Hidden sample', url:'https://bsky.app/profile/artist.bsky.social/post/123', hidden_at:'2026-12-30T12:00:00Z' }], next_id:null } };
    if (path === `${blueskyPath}/candidates/locate`) return { data: { id:'21', state:'excluded', offset:4 } };
    if (options?.params?.candidate_id === '21') return { data: reviewPage([{ id:'21', did:'did:plc:example', handle:'newartist.bsky.social', display_name:'New Artist', image_count:0, posts:[] }]) };
    return { data: reviewPage([]) };
  });
  requests.post.mockImplementation(async path => ({ data: path.endsWith('/exclusions') ? { ...record, excluded:true, review_tier:1 } : [] }));
  requests.delete.mockResolvedValue({});
  requests.unhide.mockResolvedValue(true);
});

it('switches providers and management views, changes exclusions, restores a hidden post, without placing manual addition in the review UI', async () => {
  const store = configureStore({ reducer: () => ({}) });
  render(<Provider store={store}><PrivateBlueskyCandidates params={{ columnUuid:'test-column' }} initialProvider='bluesky' /></Provider>);
  await screen.findByRole('button', { name:'Follow review' });
  fireEvent.click(screen.getByRole('button', { name:/Follow Bot/ }));
  fireEvent.click(screen.getByRole('button', { name:'Follow history' }));
  await screen.findByText('@artist@example.com');
  fireEvent.click(screen.getByRole('button', { name:'Exclude', exact:true }));
  await waitFor(() => expect(requests.post).toHaveBeenCalledWith(`${configPath}/exclusions`, { acct:record.acct }));
  await waitFor(() => expect(screen.getByRole('button', { name:'Exclude', exact:true }).disabled).toBe(true));
  fireEvent.click(screen.getByRole('button', { name:'Excluded accounts' }));
  fireEvent.click(await screen.findByRole('button', { name:'Undo exclusion' }));
  await waitFor(() => expect(requests.delete).toHaveBeenCalledWith(`${configPath}/exclusions/20`));

  fireEvent.click(screen.getByRole('button', { name:'Bluesky' }));
  fireEvent.click(screen.getByRole('button', { name:'Hidden Bluesky posts' }));
  await screen.findByText('Hidden sample');
  fireEvent.click(screen.getByRole('button', { name:'Show this Bluesky post' }));
  await waitFor(() => expect(requests.unhide).toHaveBeenCalledWith('private-bluesky-4', false));
  await screen.findByText('No hidden posts');

  fireEvent.click(screen.getByRole('button', { name:'Follow review' }));
  expect(screen.queryByRole('textbox', { name:'Bluesky handle' })).toBeNull();
});

it('opens the current review tab and exact account from a post DID', async () => {
  const store = configureStore({ reducer: () => ({}) });
  render(<Provider store={store}><PrivateBlueskyCandidates initialProvider='bluesky' initialCandidateDid='did:plc:example' /></Provider>);
  await screen.findByText('New Artist');
  expect(requests.get).toHaveBeenCalledWith(`${blueskyPath}/candidates/locate`, expect.objectContaining({ params:{ did:'did:plc:example' } }));
  expect(requests.get).toHaveBeenCalledWith(`${blueskyPath}/candidates`, expect.objectContaining({ params:expect.objectContaining({ state:'excluded', candidate_id:'21', offset:4 }) }));
  expect(screen.getByRole('button', { name:/Excluded/ }).getAttribute('aria-pressed')).toBe('true');
});

it('opens the exact Follow Bot candidate passed from a split timeline', async () => {
  const store = configureStore({ reducer: () => ({}) });
  render(<Provider store={store}><PrivateBlueskyCandidates params={{ columnUuid:'test-column' }} initialProvider='follow' initialFollowCandidate={{ id:'21', state:'followed' }} /></Provider>);
  await screen.findByText('New Artist');
  expect(requests.get).toHaveBeenCalledWith(`${configPath}/candidates`, expect.objectContaining({ params:expect.objectContaining({ state:'followed', candidate_id:'21', resume_id:'21' }) }));
});

it('adds the account from Bluesky patrol settings without showing the form in column settings', async () => {
  const store = configureStore({ reducer: () => fromJS({ settings:{ privateBlueskyEnabled:true }, status_lists:{ privateBluesky:{ sources:[] } } }), middleware:getDefaultMiddleware => getDefaultMiddleware({ immutableCheck:false, serializableCheck:false }) });
  const column = render(<Provider store={store}><PrivateBlueskySettings /></Provider>);
  expect(screen.queryByRole('textbox', { name:'Bluesky handle' })).toBeNull();
  column.unmount();
  render(<Provider store={store}><PrivateBlueskyCandidates initialProvider='bluesky' initialSection='settings' /></Provider>);
  const input = await screen.findByRole('textbox', { name:'Bluesky handle' });
  fireEvent.change(input, { target: { value:'https://bsky.app/profile/newartist.bsky.social' } });
  fireEvent.click(screen.getByRole('button', { name:'Add account' }));
  await waitFor(() => expect(requests.post).toHaveBeenCalledWith(`${blueskyPath}/sources`, { handle:'https://bsky.app/profile/newartist.bsky.social' }));
  await waitFor(() => expect(input.value).toBe(''));
  expect(requests.get).not.toHaveBeenCalledWith(`${blueskyPath}/candidates/locate`, expect.anything());
});

it('saves the current tier and exact candidate, restores them after reopening, and accepts a typed position', async () => {
  const store = configureStore({ reducer: () => ({}) });
  let reranked = false;
  requests.get.mockImplementation(async (path, options) => {
    if (path === '/api/web/tag_discovery') return { data: { items: [] } };
    const { offset = 0, resume_id: resumeId } = options.params;
    const actualOffset = reranked && resumeId === '7' ? 8 : offset;
    const id = resumeId ?? String(offset + 1);
    return { data: {
      ...reviewPage([{ id, handle: `artist${id}.bsky.social`, display_name: `Artist ${id}`, image_count: 5, posts: [] }]),
      counts: { pending: 25, deferred: 25, followed: 25, excluded: 25 },
      tier_counts: { deferred: { 1: 25, 2: 25, 3: 25 }, excluded: { 1: 25, 2: 25, 3: 25 } },
      total: 25, offset: actualOffset, next_offset: actualOffset < 24 ? actualOffset + 1 : null,
    } };
  });
  const review = () => <Provider store={store}><PrivateBlueskyCandidates initialProvider='bluesky' /></Provider>;
  const first = render(review());
  await screen.findByText('Artist 1');
  const providers = screen.getAllByRole('button').filter(button => ['Bluesky', 'Follow Bot'].includes(button.getAttribute('aria-label')));
  expect(providers.map(button => button.getAttribute('aria-label'))).toEqual(['Bluesky', 'Follow Bot']);
  fireEvent.click(screen.getByRole('button', { name: /Excluded/ }));
  const tier = await screen.findByRole('combobox', { name: 'Tier' });
  fireEvent.change(tier, { target: { value: '2' } });
  await waitFor(() => expect(screen.getByRole('textbox', { name: 'Review position' }).disabled).toBe(false));
  const input = screen.getByRole('textbox', { name: 'Review position' });
  input.focus();
  fireEvent.change(input, { target: { value: '7' } });
  fireEvent.keyDown(input, { key: 'Enter' });
  await screen.findByText('Artist 7');
  expect(screen.getByRole('textbox', { name: 'Review position' }).value).toBe('7');
  first.unmount();

  reranked = true;
  render(review());
  await screen.findByText('Artist 7');
  expect(screen.getByRole('button', { name: /Excluded/ }).getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByRole('combobox', { name: 'Tier' }).value).toBe('2');
  expect(screen.getByRole('textbox', { name: 'Review position' }).value).toBe('9');
  expect(requests.get).toHaveBeenCalledWith(`${blueskyPath}/candidates`, expect.objectContaining({ params: expect.objectContaining({ state: 'excluded', tier: 2, offset: 6, resume_id: '7' }) }));

  const resumedInput = screen.getByRole('textbox', { name: 'Review position' });
  fireEvent.change(resumedInput, { target: { value: '999' } });
  fireEvent.blur(resumedInput);
  await screen.findByText('Artist 25');
  expect(screen.getByRole('textbox', { name: 'Review position' }).value).toBe('25');
});

it('manages the Follow Bot polling servers from its feed management tab', async () => {
  const store = configureStore({ reducer: () => ({}) });
  let config = {
    saved: true, enabled: true, follow_account: 'follow_bot', interval_minutes: 10,
    only_media: true, japanese_only: true, tag_mode: 'column', custom_tags: [],
    sources: [{ host: 'example.com', last_error: null }], review_pending_count: 4,
  };
  requests.get.mockImplementation(async path => {
    if (path === '/api/web/tag_discovery') return { data: { items: [{ column_uuid: 'test-column', tag: 'StabilityAI', follow_account: 'follow_bot' }] } };
    if (path === configPath) return { data: config };
    return { data: reviewPage([]) };
  });
  requests.post.mockResolvedValue({ data: { host: 'new.example.com' } });
  requests.put.mockImplementation(async (_path, payload) => {
    config = { ...config, sources: payload.hosts.map(host => ({ host, last_error: null })) };
    return { data: config };
  });
  render(<Provider store={store}><PrivateBlueskyCandidates params={{ columnUuid: 'test-column' }} initialProvider='follow' /></Provider>);
  fireEvent.click(screen.getByRole('button', { name: 'Patrol settings' }));
  const domain = await screen.findByRole('textbox', { name: 'Server domain' });
  expect(screen.getByText('example.com')).toBeTruthy();
  fireEvent.change(domain, { target: { value: 'new.example.com' } });
  fireEvent.click(screen.getByRole('button', { name: 'Add', exact: true }));
  await screen.findByText('new.example.com');
  fireEvent.click(screen.getByRole('button', { name: 'Save settings' }));
  await waitFor(() => expect(requests.put).toHaveBeenCalledWith(configPath, expect.objectContaining({ hosts: ['example.com', 'new.example.com'] })));
});

it('keeps a single management entry in the column and opens unsaved configuration at patrol settings', async () => {
  const store = configureStore({ reducer: () => ({}) });
  const open = vi.fn();
  requests.get.mockResolvedValue({ data: { saved: false, review_pending_count: 0 } });
  render(<Provider store={store}><DeckReviewContext.Provider value={open}><TagDiscoverySettings columnUuid='new-column' /></DeckReviewContext.Provider></Provider>);
  expect(screen.queryByRole('textbox', { name: 'Server domain' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Open feed management' }));
  expect(open).toHaveBeenCalledWith({ columnUuid: 'new-column', provider: 'follow', initialSection: 'settings', initialTab: 'pending' });
});


it('reports pending counts for the column tabs and keeps the management buttons free of counts', async () => {
  const store = configureStore({ reducer: () => fromJS({ settings:{ privateBlueskyEnabled:true }, status_lists:{ privateBluesky:{ sources:[] } } }), middleware:getDefaultMiddleware => getDefaultMiddleware({ immutableCheck:false, serializableCheck:false }) });
  const blueskyCount = vi.fn();
  const followCount = vi.fn();
  requests.get.mockImplementation(async path => ({
    data: path === configPath ? { saved:true, review_pending_count:7 } : { counts:{ pending:3 } },
  }));
  render(<Provider store={store}><PrivateBlueskySettings onPendingCountChange={blueskyCount} /><TagDiscoverySettings columnUuid='test-column' onPendingCountChange={followCount} /></Provider>);
  await waitFor(() => expect(blueskyCount).toHaveBeenCalledWith(3));
  await waitFor(() => expect(followCount).toHaveBeenCalledWith(7));
  expect(screen.getAllByRole('button', {name:'Open feed management'})).toHaveLength(2);
});

it('opens pending review from both management buttons even when an earlier tab was saved', async () => {
  const store = configureStore({ reducer: () => fromJS({ settings: { privateBlueskyEnabled: true }, status_lists: { privateBluesky: { sources: [] } } }), middleware: getDefaultMiddleware => getDefaultMiddleware({ immutableCheck: false, serializableCheck: false }) });
  const open = vi.fn();
  requests.get.mockImplementation(async path => ({ data: path === configPath ? { saved: true, review_pending_count: 7 } : { counts: { pending: 3 } } }));
  const settings = render(<Provider store={store}><DeckReviewContext.Provider value={open}><PrivateBlueskySettings columnUuid='test-column' /><TagDiscoverySettings columnUuid='test-column' /></DeckReviewContext.Provider></Provider>);
  await waitFor(() => expect(requests.get).toHaveBeenCalledWith(configPath, expect.anything()));
  const buttons = screen.getAllByRole('button', { name: 'Open feed management' });
  fireEvent.click(buttons[0]);
  fireEvent.click(buttons[1]);
  expect(open).toHaveBeenCalledWith({ columnUuid: 'test-column', provider: 'bluesky', initialTab: 'pending' });
  expect(open).toHaveBeenCalledWith(expect.objectContaining({ columnUuid: 'test-column', provider: 'follow', initialTab: 'pending' }));
  settings.unmount();

  localStorage.setItem(`mastodon:feed-review:owner:${blueskyPath}/candidates:tab`, 'excluded');
  requests.get.mockResolvedValue({ data: reviewPage([]) });
  const reviewStore = configureStore({ reducer: () => ({}) });
  render(<Provider store={reviewStore}><PrivateBlueskyCandidates initialProvider='bluesky' initialTab='pending' /></Provider>);
  await waitFor(() => expect(requests.get).toHaveBeenCalledWith(`${blueskyPath}/candidates`, expect.objectContaining({ params: expect.objectContaining({ state: 'pending' }) })));
});
