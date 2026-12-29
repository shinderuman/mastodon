import type { Collection } from 'immutable';

import type { RootState } from 'mastodon/store';
import { useAppSelector } from 'mastodon/store';

import { useDeckColumn } from './deck_context';

export const deckScrollScope = (lane: number | null) =>
  lane === null ? 'source' : `split:${lane}`;

export const selectDeckFollowNewPosts = (
  state: RootState,
  uuid: string | undefined,
) => {
  const value = (state.settings as Collection<string, unknown>).getIn([
    'deckFollowNewPosts',
    uuid,
  ]);
  if (typeof value === 'boolean') return value;
  // Settings saved by the first version were stored per lane. Preserve an
  // explicit opt-out when migrating a split group to one common setting.
  return !(
    value &&
    typeof value === 'object' &&
    'some' in value &&
    (value as Collection<string, unknown>).some((setting) => setting === false)
  );
};

export const useDeckFollowNewPosts = () => {
  const deck = useDeckColumn();
  return useAppSelector((state) => selectDeckFollowNewPosts(state, deck?.uuid));
};

export interface ScrollAnchor {
  id: string;
  offset: number;
}

export interface DeckScrollPosition {
  top: number;
  anchors: ScrollAnchor[];
}

const articles = (node: HTMLElement) =>
  Array.from(
    node.querySelectorAll<HTMLElement>('.item-list > article[data-id]'),
  );

export function captureDeckScrollPosition(
  node: HTMLElement,
  followNewPosts: boolean,
): DeckScrollPosition {
  const top = node.scrollTop;
  if (top === 0 && followNewPosts) return { top, anchors: [] };

  const viewportTop = node.getBoundingClientRect().top;
  const items = articles(node);
  // The articles are in vertical order, including virtualized placeholders.
  let low = 0;
  let high = items.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    const article = items[middle];
    if (article && article.getBoundingClientRect().bottom <= viewportTop)
      low = middle + 1;
    else high = middle;
  }
  const visible = items.slice(low, low + 3);
  return {
    top,
    anchors: visible.flatMap((article) => {
      const id = article.dataset.id;
      return id
        ? [{ id, offset: article.getBoundingClientRect().top - viewportTop }]
        : [];
    }),
  };
}

// Return null if the saved article isn't in the current page yet.
export function deckScrollTop(
  node: HTMLElement,
  position: DeckScrollPosition,
): number | null {
  if (!position.anchors.length) return position.top;
  const byId = new Map(
    articles(node).map((article) => [article.dataset.id, article]),
  );
  for (const { id, offset } of position.anchors) {
    const article = byId.get(id);
    if (article) {
      return Math.max(
        0,
        node.scrollTop +
          article.getBoundingClientRect().top -
          node.getBoundingClientRect().top -
          offset,
      );
    }
  }
  return null;
}

const storageKey = (key: string) => `mastodon:deck-scroll:${key}`;

export function readDeckScrollPosition(key: string): DeckScrollPosition | null {
  try {
    const value = sessionStorage.getItem(storageKey(key));
    return value ? (JSON.parse(value) as DeckScrollPosition) : null;
  } catch {
    return null;
  }
}

export function saveDeckScrollPosition(
  key: string,
  position: DeckScrollPosition,
) {
  try {
    sessionStorage.setItem(storageKey(key), JSON.stringify(position));
  } catch {
    // The deck still works if session storage is unavailable or full.
  }
}
