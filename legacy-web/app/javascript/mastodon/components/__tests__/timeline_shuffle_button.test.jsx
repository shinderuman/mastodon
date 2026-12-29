import { useLayoutEffect } from 'react';

import { configureStore } from '@reduxjs/toolkit';
import { fromJS } from 'immutable';
import { Provider } from 'react-redux';

import { fireEvent, render, screen } from '@/testing/rendering';

import { ColumnHeader } from '../column_header';
import { ColumnBackButton } from '../column_back_button';
import { FocusTargetProvider } from '../navigation_focus_target';
import { DeckColumnContext, DeckRouteContext, DeckSplitViewContext, selectDeckColumns, selectDeckLayout } from '../../features/ui/util/deck_context';
import { buildDeckLayout } from '../../features/ui/util/deck_layout';
import {
  TimelineShuffleProvider,
  useTimelineShuffle,
} from '../../features/ui/util/timeline_shuffle_context';
import settings from '../../reducers/settings';

vi.mock('mastodon/actions/settings', async (importOriginal) => {
  const original = await importOriginal();
  return {
    ...original,
    changeSetting: (path, value) => ({ type: original.SETTING_CHANGE, path, value }),
  };
});

const RegisterTimeline = () => {
  const register = useTimelineShuffle()?.register;
  useLayoutEffect(() => register?.(), [register]);
  return null;
};

const TimelineHeader = ({ uuid, title }) => (
  <DeckColumnContext.Provider value={{
    uuid,
    columnType: 'HOME',
    showSource: true,
    count: 2,
    targets: [],
    scrollPositions: new Map(),
  }}>
    <TimelineShuffleProvider>
      <ColumnHeader title={title} />
      <RegisterTimeline />
    </TimelineShuffleProvider>
  </DeckColumnContext.Provider>
);

it('hides shuffle buttons by default and toggles the source and its split headers together', () => {
  const store = configureStore({
    reducer: { settings },
    middleware: (getDefaultMiddleware) =>
      getDefaultMiddleware({ serializableCheck: false, immutableCheck: false }),
  });

  render(
    <Provider store={store}>
      <FocusTargetProvider>
        <TimelineHeader uuid='shared' title='Source' />
        <TimelineHeader uuid='shared' title='Split' />
        <TimelineHeader uuid='other' title='Other' />
      </FocusTargetProvider>
    </Provider>,
  );

  expect(screen.queryAllByRole('button', { name: 'Shuffle posts' })).toHaveLength(0);
  fireEvent.click(screen.getAllByRole('button', { name: 'Show settings' })[0]);
  const checkbox = screen.getByRole('checkbox', { name: 'Show shuffle button' });
  expect(checkbox.checked).toBe(false);

  fireEvent.click(checkbox);
  expect(screen.getAllByRole('button', { name: 'Shuffle posts' })).toHaveLength(2);
  expect(store.getState().settings.getIn(['deckShuffleButtons', 'shared'])).toBe(true);
  expect(store.getState().settings.getIn(['deckShuffleButtons', 'other'])).toBeUndefined();

  fireEvent.click(checkbox);
  expect(screen.queryAllByRole('button', { name: 'Shuffle posts' })).toHaveLength(0);
});

it('provides a visibility setting on account timelines without a regular column header', () => {
  const store = configureStore({
    reducer: { settings },
    middleware: (getDefaultMiddleware) =>
      getDefaultMiddleware({ serializableCheck: false, immutableCheck: false }),
  });
  render(
    <Provider store={store}>
      <TimelineShuffleProvider>
        <ColumnBackButton />
        <RegisterTimeline />
      </TimelineShuffleProvider>
    </Provider>,
  );
  expect(screen.queryByRole('button', { name: 'Shuffle posts' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Show settings' }));
  fireEvent.click(screen.getByRole('checkbox', { name: 'Show shuffle button' }));
  expect(screen.getByRole('button', { name: 'Shuffle posts' })).toBeTruthy();
  expect(store.getState().settings.getIn(['deckShuffleButtons', 'route:/'])).toBe(true);
});


it('moves the unpinned route using the existing column header arrows', () => {
  const store = configureStore({
    reducer: { settings },
    middleware: getDefaultMiddleware => getDefaultMiddleware({ serializableCheck: false, immutableCheck: false }),
  });
  store.dispatch({ type: 'SETTING_CHANGE', path: ['columns'], value: fromJS([
    { id: 'COMPOSE', uuid: 'compose' }, { id: 'HOME', uuid: 'home' },
  ]) });
  const layout = () => buildDeckLayout(selectDeckColumns(store.getState()), selectDeckLayout(store.getState()));
  render(
    <Provider store={store}>
      <FocusTargetProvider>
        <DeckRouteContext.Provider value>
          <ColumnHeader title='Route' multiColumn onPin={() => {}} />
        </DeckRouteContext.Provider>
      </FocusTargetProvider>
    </Provider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Show settings' }));
  const left = screen.getByRole('button', { name: 'Move column to the left' });
  const right = screen.getByRole('button', { name: 'Move column to the right' });
  expect(right.disabled).toBe(true);
  const previous = layout();
  fireEvent.click(left);
  expect(layout().at(-2)).toEqual({ kind: 'route' });
  fireEvent.click(right);
  expect(layout()).toEqual(previous);
});

it('shares the new-post scroll setting across split lanes', () => {
  const store = configureStore({
    reducer: { settings },
    middleware: getDefaultMiddleware => getDefaultMiddleware({ serializableCheck: false, immutableCheck: false }),
  });
  render(
    <Provider store={store}>
      <FocusTargetProvider>
        <DeckColumnContext.Provider value={{ uuid: 'shared', columnType: 'HASHTAG', count: 2, targets: [], scrollPositions: new Map(), showSource: true }}>
          <DeckSplitViewContext.Provider value={0}>
            <ColumnHeader title='First' multiColumn pinned />
          </DeckSplitViewContext.Provider>
          <DeckSplitViewContext.Provider value={1}>
            <ColumnHeader title='Second' multiColumn pinned />
          </DeckSplitViewContext.Provider>
        </DeckColumnContext.Provider>
      </FocusTargetProvider>
    </Provider>,
  );
  fireEvent.click(screen.getAllByRole('button', { name: 'Show settings' })[0]);
  fireEvent.click(screen.getByRole('button', { name: 'Display' }));
  const checkbox = screen.getByRole('checkbox', { name: 'Follow new posts when at the top' });
  expect(checkbox.checked).toBe(true);
  fireEvent.click(checkbox);
  expect(store.getState().settings.getIn(['deckFollowNewPosts', 'shared'])).toBe(false);
  fireEvent.click(screen.getAllByRole('button', { name: 'Show settings' })[0]);
  fireEvent.click(screen.getAllByRole('button', { name: 'Display' }).at(-1));
  expect(screen.getAllByRole('checkbox', { name: 'Follow new posts when at the top' }).every(box => !box.checked)).toBe(true);
});
