import {
  Children,
  isValidElement,
  forwardRef,
  useRef,
  useImperativeHandle,
} from 'react';
import type { Ref } from 'react';
import { createPortal } from 'react-dom';

import classNames from 'classnames';

import { Helmet } from '@unhead/react/helmet';

import {
  ColumnIndexContext,
  DeckSplitViewContext,
  useDeckBlur,
  useDeckColumn,
  useDeckSplitView,
} from 'mastodon/features/ui/util/deck_context';
import { TimelineShuffleProvider } from 'mastodon/features/ui/util/timeline_shuffle_context';
import { scrollTop } from 'mastodon/scroll';

export interface ColumnRef {
  scrollTop: () => void;
  node: HTMLDivElement | null;
}

interface ColumnProps {
  children?: React.ReactNode;
  label?: string;
  bindToDocument?: boolean;
  className?: string;
}

export const Column = forwardRef<ColumnRef, ColumnProps>(
  ({ children, label, bindToDocument, className }, ref: Ref<ColumnRef>) => {
    const nodeRef = useRef<HTMLDivElement>(null);
    const deck = useDeckColumn();
    const splitView = useDeckSplitView();
    const blur = useDeckBlur();

    useImperativeHandle(ref, () => ({
      node: nodeRef.current,

      scrollTop() {
        let scrollable = null;

        if (bindToDocument) {
          scrollable = document.scrollingElement;
        } else {
          scrollable = nodeRef.current?.querySelector('.scrollable');
        }

        if (!scrollable) {
          return;
        }

        scrollTop(scrollable);
      },
    }));

    const source = (
      <TimelineShuffleProvider>
        <div
          role='region'
          aria-label={label}
          className={classNames('column', className)}
          ref={nodeRef}
        >
          {children}
        </div>
      </TimelineShuffleProvider>
    );

    if (!deck?.count || splitView !== null) return source;

    const splitChildren = Children.toArray(children).filter(
      (child) => !isValidElement(child) || child.type !== Helmet,
    );

    // The timeline component is mounted once. Only its presentation is
    // rendered in each split slot, sharing the existing data and subscription.
    return (
      <>
        {deck.showSource && source}
        <TimelineShuffleProvider>
          {deck.targets.map(({ index, columnIndex, element }) =>
            createPortal(
              <ColumnIndexContext.Provider value={columnIndex}>
                <DeckSplitViewContext.Provider value={index}>
                  <div
                    role='region'
                    aria-label={`${label ?? ''} (${index + 1}/${deck.count})`}
                    className={classNames('column', 'split-column', className, {
                      'split-column--blurred': blur?.blurred,
                    })}
                  >
                    {splitChildren}
                  </div>
                </DeckSplitViewContext.Provider>
              </ColumnIndexContext.Provider>,
              element,
              String(index),
            ),
          )}
        </TimelineShuffleProvider>
      </>
    );
  },
);

Column.displayName = 'Column';

// eslint-disable-next-line import/no-default-export
export default Column;
