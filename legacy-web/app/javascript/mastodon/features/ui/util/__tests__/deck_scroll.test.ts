import { describe, expect, it } from 'vitest';

import {
  captureDeckScrollPosition,
  deckScrollTop,
  readDeckScrollPosition,
  saveDeckScrollPosition,
} from '../deck_scroll';

const timeline = (ids: string[], top = 0) => {
  const node = document.createElement('div');
  node.scrollTop = top;
  node.getBoundingClientRect = () => new DOMRect(0, 0, 100, 200);
  const list = document.createElement('div');
  list.className = 'item-list';
  node.append(list);
  ids.forEach((id, index) => {
    const article = document.createElement('article');
    article.dataset.id = id;
    article.getBoundingClientRect = () =>
      new DOMRect(0, index * 100 - node.scrollTop, 100, 100);
    list.append(article);
  });
  return node;
};

describe('deck scroll position', () => {
  it('holds the previously visible post at the top when following is disabled', () => {
    const before = timeline(['3', '2', '1']);
    const after = timeline(['5', '4', '3', '2', '1']);
    expect(deckScrollTop(after, captureDeckScrollPosition(before, false))).toBe(
      200,
    );
    expect(deckScrollTop(after, captureDeckScrollPosition(before, true))).toBe(
      0,
    );
  });

  it('restores a saved post and its offset once an older page is loaded', () => {
    const position = captureDeckScrollPosition(
      timeline(['5', '4', '3', '2', '1'], 150),
      true,
    );
    saveDeckScrollPosition('test', position);
    const restored = readDeckScrollPosition('test');
    expect(restored).toEqual(position);
    expect(deckScrollTop(timeline(['7', '6', '5']), position)).toBeNull();
    expect(
      deckScrollTop(timeline(['7', '6', '5', '4', '3', '2', '1']), position),
    ).toBe(350);
    sessionStorage.removeItem('mastodon:deck-scroll:test');
  });

  it('uses a neighboring post if the original anchor was deleted', () => {
    const position = captureDeckScrollPosition(
      timeline(['5', '4', '3', '2', '1'], 150),
      false,
    );
    expect(
      deckScrollTop(timeline(['7', '6', '5', '3', '2', '1']), position),
    ).toBe(250);
  });
});
