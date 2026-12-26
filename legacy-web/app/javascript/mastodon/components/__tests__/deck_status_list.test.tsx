import { configureStore } from '@reduxjs/toolkit';
import { fromJS, List } from 'immutable';
import { Provider } from 'react-redux';

import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import {
  DeckColumnContext,
  DeckSplitViewContext,
} from '../../features/ui/util/deck_context';
import type { DeckPostPresentation } from '../../features/ui/util/deck_rules';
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

vi.mock('../scrollable_list', () => ({
  default: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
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
