import { configureStore } from '@reduxjs/toolkit';
import { fromJS } from 'immutable';
import { Provider } from 'react-redux';

import { cleanup, render } from '@/testing/rendering';

import { DeckColumnContext } from '../../features/ui/util/deck_context';
import { saveDeckScrollPosition } from '../../features/ui/util/deck_scroll';
import ScrollableList from '../scrollable_list';

vi.mock('../../containers/intersection_observer_article_container', () => ({
  default: ({ id, children }) => <article data-id={id}>{children}</article>,
}));
vi.mock('../../features/ui/util/intersection_observer_wrapper', () => ({
  default: class { connect() {} disconnect() {} },
}));

const deck = { uuid: 'ai', columnType: 'HASHTAG', showSource: true, count: 0, targets: [], scrollPositions: new Map() };
const key = '123:ai:source:tag';

beforeEach(() => {
  sessionStorage.clear();
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function () {
    if (this.tagName === 'ARTICLE') {
      const scrollable = this.closest('.scrollable');
      const index = Array.from(this.parentElement.children).indexOf(this);
      return new DOMRect(0, index * 100 - scrollable.scrollTop, 100, 100);
    }
    return new DOMRect(0, 0, 100, 200);
  });
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function () {
    return this.querySelectorAll('article').length * 100;
  });
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(200);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  sessionStorage.clear();
});

const mount = (follow, ids, props = {}) => {
  const store = configureStore({
    reducer: () => ({ settings: fromJS({ deckFollowNewPosts: { ai: { source: follow } } }), dropdownMenu: {} }),
    middleware: getDefaultMiddleware => getDefaultMiddleware({ serializableCheck: false, immutableCheck: false }),
  });
  const view = (items, extra = {}) => (
    <Provider store={store}>
      <DeckColumnContext.Provider value={deck}>
        <ScrollableList scrollKey='tag' trackScroll={false} {...props} {...extra}>
          {items.map(id => <div key={id}>{id}</div>)}
        </ScrollableList>
      </DeckColumnContext.Provider>
    </Provider>
  );
  const result = render(view(ids));
  return { ...result, update: (items, extra) => result.rerender(view(items, extra)) };
};

it('keeps the existing article in view when new posts arrive with following disabled', () => {
  const { container, update } = mount(false, ['3', '2', '1']);
  const node = container.querySelector('.scrollable');
  update(['5', '4', '3', '2', '1']);
  expect(node.scrollTop).toBe(200);
});

it('continues to show new posts at the top with following enabled', () => {
  const { container, update } = mount(true, ['3', '2', '1']);
  update(['5', '4', '3', '2', '1']);
  expect(container.querySelector('.scrollable').scrollTop).toBe(0);
});

it('loads older pages before restoring an off-screen saved post', () => {
  saveDeckScrollPosition(key, { top: 150, anchors: [{ id: '4', offset: -50 }] });
  const loadMore = vi.fn();
  const { container, update } = mount(false, ['7', '6', '5'], { onLoadMore: loadMore, hasMore: true });
  expect(loadMore).toHaveBeenCalledTimes(1);
  update(['7', '6', '5', '4', '3', '2', '1'], { hasMore: false });
  expect(container.querySelector('.scrollable').scrollTop).toBe(350);
});


it('reports physical top even when automatic following is disabled', () => {
  const onScrollToTop = vi.fn();
  mount(false, ['3', '2', '1'], { onScrollToTop });
  expect(onScrollToTop).toHaveBeenCalledWith(true);
});
