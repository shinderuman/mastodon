import PropTypes from 'prop-types';
import { useCallback, useContext } from 'react';

import { configureStore } from '@reduxjs/toolkit';
import { fromJS } from 'immutable';
import { Provider } from 'react-redux';
import { Link, useLocation } from 'react-router-dom';

import { act, fireEvent, render, screen } from '@/testing/rendering';

import settings from 'mastodon/reducers/settings';
import { IdentityContext } from 'mastodon/identity_context';

import { DeckReviewContext, DeckRouteContext, DeckVideoContext, useColumnIndexContext } from '../../util/deck_context';
import { ColumnsArea } from '../columns_area';

vi.mock('../../hooks/useBreakpoint', () => ({ useBreakpoint: () => true }));

vi.mock('../../util/async-components', async (importOriginal) => {
  const original = await importOriginal();
  return {
    ...original,
    Compose: () => Promise.resolve({ default: () => {
      const video = useContext(DeckVideoContext);
      return <div className='drawer' data-testid='compose'><button type='button' onClick={video?.toggle}>Toggle video</button></div>;
    } }),
    HomeTimeline: () => Promise.resolve({ default: () => <div className='column' data-testid='home'>Home</div> }),
    Notifications: () => Promise.resolve({ default: () => <div className='column' data-testid='notifications'>Notifications</div> }),
    PrivateBlueskyCandidates: () => Promise.resolve({ default: ({ onClose, initialTab }) => <div data-testid='review' className='column'><span>{initialTab}</span><button type='button' onClick={onClose}>Close review</button></div> }),
  };
});

vi.mock('../deck_video_player', () => ({
  // eslint-disable-next-line react/prop-types -- The test double reports the video mode.
  DeckVideoPlayer: ({ open, wide }) => <div data-testid='video' hidden={!open} data-wide={!!wide} />,
}));

const RouteView = ({ multiColumn }) => {
  const isRoute = useContext(DeckRouteContext);
  const index = useColumnIndexContext();
  const openReview = useContext(DeckReviewContext);
  const openRegistered = useCallback(() => openReview({ initialTab: 'followed' }), [openReview]);
  const { pathname } = useLocation();
  return (
    <div className='column' data-testid='route' data-index={index} data-route={isRoute && multiColumn}>
      <span>{pathname}</span>
      <Link to='/deck/public'>Live feed</Link>
      <button type='button' onClick={openRegistered}>Open registered accounts</button>
    </div>
  );
};

RouteView.propTypes = { multiColumn: PropTypes.bool };

it('renders the current route once in its stacked group across navigation, reversal and separation', async () => {
  const store = configureStore({
    reducer: { settings, modal: () => fromJS({ stack: [] }) },
    middleware: getDefaultMiddleware => getDefaultMiddleware({ serializableCheck: false, immutableCheck: false }),
  });
  store.dispatch({ type: 'SETTING_CHANGE', path: ['columns'], value: fromJS([
    { id: 'HOME', uuid: 'home' }, { id: 'NOTIFICATIONS', uuid: 'notifications' },
  ]) });
  const setGroups = groups => store.dispatch({ type: 'SETTING_CHANGE', path: ['deckLayout'], value: fromJS({ groups, splits: {} }) });
  setGroups([{ top: 'route', bottom: 'home', topPercent: 40 }]);

  render(<Provider store={store}><ColumnsArea><RouteView /></ColumnsArea></Provider>);
  const route = screen.getByTestId('route');
  const home = await screen.findByTestId('home');
  expect(route.parentElement.classList.contains('deck-column-group')).toBe(true);
  expect(Array.from(route.parentElement.children)).toEqual([route, home]);
  expect(route.getAttribute('data-index')).toBe('1');
  expect(route.getAttribute('data-route')).toBe('true');

  fireEvent.click(screen.getByRole('button', { name: 'Open registered accounts' }));
  const review = await screen.findByTestId('review');
  expect(review.previousElementSibling).toBe(route.parentElement);
  expect(review.textContent).toContain('followed');

  fireEvent.click(screen.getByRole('link', { name: 'Live feed' }));
  expect(screen.getByTestId('route')).toBe(route);
  expect(screen.getByText('/deck/public')).toBeTruthy();
  expect(screen.getByTestId('review')).toBe(review);

  fireEvent.click(screen.getByRole('button', { name: 'Close review' }));
  expect(screen.queryByTestId('review')).toBeNull();
  expect(screen.getByTestId('route')).toBe(route);

  act(() => setGroups([{ top: 'home', bottom: 'route', topPercent: 60, anchor: 'home' }]));
  expect(Array.from(route.parentElement.children)).toEqual([home, route]);
  expect(route.parentElement.style.gridTemplateRows).toBe('minmax(0, 60fr) minmax(0, 40fr)');
  expect(route.getAttribute('data-index')).toBe('2');

  act(() => setGroups([]));
  const separated = screen.getByTestId('route');
  expect(separated.parentElement.classList.contains('columns-area')).toBe(true);
  expect(screen.getAllByTestId('route')).toHaveLength(1);
});

it('cycles the video player without remounting it or changing the saved deck layout', async () => {
  const store = configureStore({
    reducer: { settings, modal: () => fromJS({ stack: [] }) },
    middleware: getDefaultMiddleware => getDefaultMiddleware({ serializableCheck: false, immutableCheck: false }),
  });
  const layout = { groups: [{ top: 'compose', bottom: 'route', topPercent: 50 }], splits: {} };
  store.dispatch({ type: 'SETTING_CHANGE', path: ['columns'], value: fromJS([
    { id: 'COMPOSE', uuid: 'compose' }, { id: 'HOME', uuid: 'home' }, { id: 'NOTIFICATIONS', uuid: 'notifications' },
  ]) });
  store.dispatch({ type: 'SETTING_CHANGE', path: ['deckLayout'], value: fromJS(layout) });
  render(<IdentityContext.Provider value={{ signedIn: true, accountId: 'owner', permissions: 0 }}><Provider store={store}><ColumnsArea><RouteView /></ColumnsArea></Provider></IdentityContext.Provider>);
  const compose = await screen.findByTestId('compose');
  const home = await screen.findByTestId('home');
  const toggle = screen.getByRole('button', { name: 'Toggle video' });
  expect(compose.parentElement.contains(screen.getByTestId('route'))).toBe(true);
  expect(screen.queryByTestId('video')).toBeNull();

  fireEvent.click(toggle);
  const video = screen.getByTestId('video');
  expect(video.hidden).toBe(false);
  expect(video.dataset.wide).toBe('false');
  expect(video.previousElementSibling).toBe(home);

  fireEvent.click(toggle);
  const stackedHome = await screen.findByTestId('home');
  expect(compose.parentElement.contains(stackedHome)).toBe(true);
  expect(screen.getByTestId('compose')).toBe(compose);
  expect(screen.getByTestId('video')).toBe(video);
  expect(video.dataset.wide).toBe('true');
  expect(video.previousElementSibling).toBe(compose.parentElement);
  expect(video.nextElementSibling).toBe(screen.getByTestId('route'));

  fireEvent.click(toggle);
  expect(screen.getByTestId('video')).toBe(video);
  expect(video.hidden).toBe(true);
  expect(compose.parentElement.contains(screen.getByTestId('route'))).toBe(true);
  expect(store.getState().settings.get('deckLayout').toJS()).toEqual(layout);
});
