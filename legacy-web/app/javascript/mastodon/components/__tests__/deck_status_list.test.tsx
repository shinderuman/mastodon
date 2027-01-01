import { configureStore } from '@reduxjs/toolkit';
import { fromJS, List, Set as ImmutableSet } from 'immutable';
import { Provider } from 'react-redux';

import { cleanup, fireEvent, render, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import {
  DeckColumnContext,
  DeckSplitViewContext,
} from '../../features/ui/util/deck_context';
import type { DeckPostPresentation } from '../../features/ui/util/deck_rules';
import { TimelineShuffleProvider } from '../../features/ui/util/timeline_shuffle_context';
import StatusList from '../status_list';

vi.mock('../status_quoted', () => ({
  StatusQuoteManager: ({
    id,
    deckPresentation,
  }: {
    id: string;
    deckPresentation?: DeckPostPresentation;
  }) => <div data-expand={deckPresentation?.expandContentWarnings}>{id}</div>,
}));

vi.mock('../private_bluesky_status', () => ({
  PrivateBlueskyStatus: ({ id }: { id: string }) => <div>{id}</div>,
}));

vi.mock('../scrollable_list', () => ({
  default: ({
    children,
    onScrollToTop,
    onScroll,
  }: {
    children: React.ReactNode;
    onScrollToTop?: () => void;
    onScroll?: () => void;
  }) => (
    <div>
      {children}
      {onScrollToTop && (
        <button type='button' onClick={onScrollToTop}>
          Top
        </button>
      )}
      {onScroll && (
        <button type='button' onClick={onScroll}>
          Scroll
        </button>
      )}
    </div>
  ),
}));

afterEach(cleanup);

it('partitions posts before applying lane-specific rules and keeps the source independent', () => {
  const state = {
    settings: fromJS({
      deckRules: {
        ai: {
          source: [{ type: 'expandContentWarnings', accounts: [] }],
          split: [{ type: 'removeArticle', accounts: [] }],
          'split:1': [],
        },
      },
    }),
    accounts: fromJS({ artist: { acct: 'artist@example.com' } }),
    statuses: fromJS(
      Object.fromEntries(
        ['1', '2', '3', '4'].map((id) => [
          id,
          {
            account: 'artist',
            contentHtml: '<p>Post</p>',
            media_attachments: id === '3' ? [{ type: 'image' }] : [],
          },
        ]),
      ),
    ),
  };
  const store = configureStore({
    reducer: () => state,
    middleware: (getDefaultMiddleware) =>
      getDefaultMiddleware({ serializableCheck: false, immutableCheck: false }),
  });
  const deck = {
    uuid: 'ai',
    columnType: 'HASHTAG',
    showSource: true,
    count: 2,
    targets: [],
    scrollPositions: new Map<string, boolean>(),
  };
  const view = (lane: number | null) => (
    <Provider store={store}>
      <DeckColumnContext.Provider value={deck}>
        <DeckSplitViewContext.Provider value={lane}>
          <StatusList
            statusIds={List(['1', '2', '3', '4'])}
            scrollKey='ai'
            timelineId='hashtag:ai'
          />
        </DeckSplitViewContext.Provider>
      </DeckColumnContext.Provider>
    </Provider>
  );
  const rendered = render(view(0));
  expect(rendered.container.textContent).toBe('3');
  rendered.rerender(view(1));
  expect(rendered.container.textContent).toBe('24');
  rendered.rerender(view(null));
  expect(rendered.container.textContent).toBe('1234');
  expect(
    rendered.container.querySelectorAll('[data-expand=true]'),
  ).toHaveLength(4);
});

it('counts only arrivals in each of three lanes and clears only the lane read at the top', () => {
  const state = { settings: fromJS({}) };
  const store = configureStore({
    reducer: () => state,
    middleware: (getDefaultMiddleware) =>
      getDefaultMiddleware({ serializableCheck: false, immutableCheck: false }),
  });
  const counts = new Map<string, number>();
  const onScrollToTop = vi.fn();
  const deck = {
    uuid: 'unread-three',
    columnType: 'HASHTAG',
    showSource: false,
    count: 3,
    targets: [],
    scrollPositions: new Map([
      ['split:0', false],
      ['split:1', false],
      ['split:2', false],
    ]),
    setUnreadCount: (scope: string, count: number | undefined) => {
      if (count === undefined) counts.delete(scope);
      else counts.set(scope, count);
    },
  };
  const view = (ids: string[], unread: string[], pending: string[] = []) => (
    <Provider store={store}>
      <DeckColumnContext.Provider value={deck}>
        <TimelineShuffleProvider>
          {[0, 1, 2].map((lane) => (
            <section key={lane} data-testid={`lane-${lane}`}>
              <DeckSplitViewContext.Provider value={lane}>
                <StatusList
                  statusIds={List(ids)}
                  unreadStatusIds={ImmutableSet(unread)}
                  pendingStatusIds={List(pending)}
                  scrollKey='unread-three'
                  timelineId='hashtag:unread-three'
                  onScrollToTop={onScrollToTop}
                />
              </DeckSplitViewContext.Provider>
            </section>
          ))}
        </TimelineShuffleProvider>
      </DeckColumnContext.Provider>
    </Provider>
  );
  const ids = ['6', 'private-bluesky-5', '4', '3', '2', '1'];
  const unread = ['6', 'private-bluesky-5', '3'];
  const rendered = render(view(ids, unread));
  expect([...counts.values()]).toEqual([2, 1, 0]);
  fireEvent.click(
    within(rendered.getByTestId('lane-0')).getByRole('button', { name: 'Top' }),
  );
  expect([...counts.values()]).toEqual([0, 1, 0]);

  fireEvent.click(
    within(rendered.getByTestId('lane-0')).getByRole('button', {
      name: 'Scroll',
    }),
  );
  rendered.rerender(view(['7', ...ids], ['7', ...unread], ['8', '9']));
  // The previous arrivals stay acknowledged in lane 0; new arrivals and
  // projected pending posts are distributed using the stable assignments.
  expect([...counts.values()]).toEqual([1, 2, 1]);
});
