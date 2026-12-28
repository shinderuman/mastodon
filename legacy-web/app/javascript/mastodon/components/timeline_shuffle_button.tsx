import { useCallback } from 'react';

import { useIntl, defineMessage } from 'react-intl';

import ShuffleIcon from '@/material-icons/400-24px/shuffle.svg?react';
import { useColumnsContext } from 'mastodon/features/ui/util/columns_context';
import {
  useDeckColumn,
  useDeckSplitView,
} from 'mastodon/features/ui/util/deck_context';
import { canShuffleTimeline } from 'mastodon/features/ui/util/timeline_shuffle';
import { useTimelineShuffle } from 'mastodon/features/ui/util/timeline_shuffle_context';
import { scrollTop } from 'mastodon/scroll';

import { Icon } from './icon';

const shuffleLabel = defineMessage({
  id: 'column_header.shuffle',
  defaultMessage: 'Shuffle posts',
});

export const TimelineShuffleButton: React.FC<{
  onScrollToTop?: () => void;
  onShuffle?: () => void;
  disabled?: boolean;
}> = ({ onScrollToTop, onShuffle, disabled }) => {
  const intl = useIntl();
  const controller = useTimelineShuffle();
  const deck = useDeckColumn();
  const splitView = useDeckSplitView();
  const { multiColumn } = useColumnsContext();
  const shuffle = onShuffle ?? controller?.shuffle;

  const handleShuffle = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      event.stopPropagation();
      shuffle?.();
      if (splitView !== null && deck) {
        for (const target of deck.targets) {
          const scrollable = target.element.querySelector('.scrollable');
          if (scrollable) scrollTop(scrollable);
        }
      } else if (onScrollToTop) {
        onScrollToTop();
      } else {
        const scrollable = multiColumn
          ? event.currentTarget.closest('.column')?.querySelector('.scrollable')
          : document.scrollingElement;
        if (scrollable) scrollTop(scrollable);
      }
    },
    [deck, multiColumn, onScrollToTop, shuffle, splitView],
  );

  if (!controller?.views) return null;

  const label = intl.formatMessage(shuffleLabel);
  return (
    <button
      type='button'
      className='column-header__button column-header__shuffle'
      aria-label={label}
      title={label}
      disabled={disabled ?? !canShuffleTimeline(controller.timeline)}
      onClick={handleShuffle}
    >
      <Icon id='shuffle' icon={ShuffleIcon} noFill />
    </button>
  );
};
