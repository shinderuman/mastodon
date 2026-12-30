import { fireEvent, render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import {
  focusPreservingDeckPosition,
  preserveDeckHorizontalScroll,
  preserveDeckPositionOnClick,
  preventDeckControlFocusScroll,
} from 'mastodon/scroll';

describe('deck horizontal scrolling', () => {
  it('focuses a partially visible control without scrolling or cancelling its click', () => {
    const onClick = vi.fn();
    const { getByRole } = render(
      <main onMouseDownCapture={preventDeckControlFocusScroll}>
        <button type='button' onClick={onClick}>
          Open settings
        </button>
      </main>,
    );
    const deck = getByRole('main');
    const button = getByRole('button');
    vi.spyOn(deck, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(0, 0, 100, 200),
    );
    const bounds = vi.spyOn(button, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(80, 0, 40, 20),
    );
    const focus = vi.spyOn(button, 'focus');

    expect(fireEvent.mouseDown(button)).toBe(false);
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
    fireEvent.click(button);
    expect(onClick).toHaveBeenCalledOnce();

    focus.mockClear();
    bounds.mockReturnValue(new DOMRect(10, 0, 40, 20));
    expect(fireEvent.mouseDown(button)).toBe(true);
    expect(focus).not.toHaveBeenCalled();
  });

  it('restores the horizontal position after click-driven layout and focus changes', async () => {
    const { getByRole } = render(
      <main onClickCapture={preserveDeckPositionOnClick}>
        <button type='button'>Open settings</button>
      </main>,
    );
    const deck = getByRole('main');
    deck.scrollLeft = 350;
    fireEvent.click(getByRole('button'));
    deck.scrollLeft = 900;
    deck.scrollTop = 45;

    await new Promise<void>((resolve) => {
      requestAnimationFrame(() => {
        resolve();
      });
    });
    expect(deck.scrollLeft).toBe(350);
    expect(deck.scrollTop).toBe(45);

    // Manual scrolling on the deck itself must remain possible.
    fireEvent.click(deck);
    deck.scrollLeft = 700;
    await new Promise<void>((resolve) => {
      requestAnimationFrame(() => {
        resolve();
      });
    });
    expect(deck.scrollLeft).toBe(700);
  });

  it('keeps vertical scrolling while preserving the outer deck during automatic focus and scrolling', () => {
    const { getByRole } = render(
      <div className='layout-multiple-columns'>
        <main className='columns-area'>
          <div className='scrollable'>
            <button type='button'>Post</button>
          </div>
        </main>
      </div>,
    );
    const deck = getByRole('main');
    const button = getByRole('button');
    const timeline = button.parentElement;
    if (!timeline) throw new Error('Missing timeline');
    deck.scrollLeft = 400;
    const focus = vi.spyOn(button, 'focus').mockImplementation(() => {
      deck.scrollLeft = 0;
      timeline.scrollTop = 100;
    });

    focusPreservingDeckPosition(button);
    expect(focus).toHaveBeenCalledOnce();
    expect(deck.scrollLeft).toBe(400);
    expect(timeline.scrollTop).toBe(100);

    preserveDeckHorizontalScroll(button, () => {
      deck.scrollLeft = 1200;
      timeline.scrollTop = 200;
    });
    expect(deck.scrollLeft).toBe(400);
    expect(timeline.scrollTop).toBe(200);
  });
});
