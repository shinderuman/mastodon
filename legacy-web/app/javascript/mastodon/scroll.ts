import type { MouseEvent } from 'react';

const easingOutQuint = (
  x: number,
  t: number,
  b: number,
  c: number,
  d: number,
) => c * ((t = t / d - 1) * t * t * t * t + 1) + b;
const scroll = (
  node: Element,
  key: 'scrollTop' | 'scrollLeft',
  target: number,
) => {
  const startTime = Date.now();
  const offset = node[key];
  const gap = target - offset;
  const duration = 1000;
  let interrupt = false;

  const step = () => {
    const elapsed = Date.now() - startTime;
    const percentage = elapsed / duration;

    if (percentage > 1 || interrupt) {
      return;
    }

    node[key] = easingOutQuint(0, elapsed, offset, gap, duration);
    requestAnimationFrame(step);
  };

  step();

  return () => {
    interrupt = true;
  };
};

const isScrollBehaviorSupported =
  'scrollBehavior' in document.documentElement.style;

export const scrollTop = (node: Element) =>
  requestIdleCallback(() => {
    if (isScrollBehaviorSupported) {
      node.scrollTo({ top: 0, behavior: 'smooth' });
    } else {
      scroll(node, 'scrollTop', 0);
    }
  });

// Automatic focus and vertical scrolling can make the browser scroll the
// outer deck horizontally as well. Restore only that outer scroll position.
export function preserveDeckHorizontalScroll(
  element: Element,
  action: () => void,
) {
  const deck = element.closest('.layout-multiple-columns .columns-area');
  const left = deck?.scrollLeft;
  action();
  if (deck && left !== undefined && deck.scrollLeft !== left) {
    deck.scrollLeft = left;
  }
}

export function focusPreservingDeckPosition(
  element: HTMLElement | null | undefined,
) {
  if (element) {
    preserveDeckHorizontalScroll(element, () => {
      element.focus();
    });
  }
}

// Chromium can scroll the whole deck when focusing a button that is partly
// outside the horizontal viewport. Keep its native click and focus semantics.
export const preventDeckControlFocusScroll = (event: MouseEvent<HTMLElement>) => {
  if (
    event.button !== 0 ||
    event.ctrlKey ||
    event.metaKey ||
    event.shiftKey ||
    event.altKey ||
    event.defaultPrevented ||
    !(event.target instanceof Element)
  ) {
    return;
  }

  const control = event.target.closest<HTMLElement>(
    'button, a[href], input[type="button"], input[type="submit"], input[type="reset"], input[type="checkbox"], input[type="radio"], [role="button"]',
  );
  const deck = event.currentTarget;
  if (!control || !deck.contains(control) || control.matches(':disabled'))
    return;

  const viewport = deck.getBoundingClientRect();
  const bounds = control.getBoundingClientRect();
  if (bounds.left >= viewport.left && bounds.right <= viewport.right) return;

  event.preventDefault();
  control.focus({ preventScroll: true });
};

// A click may mount or focus another control (for example a newly opened
// settings panel). Keep the horizontal position through that render as well.
export const preserveDeckPositionOnClick = (event: MouseEvent<HTMLElement>) => {
  const deck = event.currentTarget;
  if (
    !(event.target instanceof Node) ||
    event.target === deck ||
    !deck.contains(event.target)
  ) return;

  const left = deck.scrollLeft;
  requestAnimationFrame(() => {
    if (deck.isConnected && deck.scrollLeft !== left) deck.scrollLeft = left;
  });
};
