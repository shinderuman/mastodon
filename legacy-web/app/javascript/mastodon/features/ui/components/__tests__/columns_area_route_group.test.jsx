import PropTypes from 'prop-types';
import { useCallback, useContext } from 'react';

import { configureStore } from '@reduxjs/toolkit';
import { fromJS } from 'immutable';
import { Provider } from 'react-redux';
import { Link, useLocation } from 'react-router-dom';

import { act, fireEvent, render, screen } from '@/testing/rendering';

import settings from 'mastodon/reducers/settings';

import { DeckReviewContext, DeckRouteContext, useColumnIndexContext } from '../../util/deck_context';
import { ColumnsArea } from '../columns_area';

vi.mock('../../hooks/useBreakpoint', () => ({ useBreakpoint: () => true }));

vi.mock('../../util/async-components', async (importOriginal) => {
  const original = await importOriginal();
  return {
    ...original,
    HomeTimeline: () => Promise.resolve({ default: () => <div className='column' data-testid='home'>Home</div> }),
    Notifications: () => Promise.resolve({ default: () => <div className='column' data-testid='notifications'>Notifications</div> }),
    PrivateBlueskyCandidates: () => Promise.resolve({ default: ({ onClose, initialTab }) => <div data-testid='review' className='column'><span>{initialTab}</span><button type='button' onClick={onClose}>Close review</button></div> }),
  };
});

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
