import { useCallback } from 'react';

import { useIntl, defineMessage, FormattedMessage } from 'react-intl';

import type { Collection } from 'immutable';

import ShuffleIcon from '@/material-icons/400-24px/shuffle.svg?react';
import { changeSetting } from 'mastodon/actions/settings';
import { useColumnsContext } from 'mastodon/features/ui/util/columns_context';
import {
  useDeckColumn,
  useDeckSplitView,
} from 'mastodon/features/ui/util/deck_context';
import { canShuffleTimeline } from 'mastodon/features/ui/util/timeline_shuffle';
import { useTimelineShuffle } from 'mastodon/features/ui/util/timeline_shuffle_context';
import { scrollTop } from 'mastodon/scroll';
import { useAppDispatch, useAppSelector } from 'mastodon/store';

import { Icon } from './icon';

const shuffleLabel = defineMessage({
  id: 'column_header.shuffle',
  defaultMessage: 'Shuffle posts',
});

const useShuffleButtonVisible = (settingsKey: string) =>
  useAppSelector(
    (state) =>
      (state.settings as Collection<string, unknown>).getIn([
        'deckShuffleButtons',
        settingsKey,
      ]) === true,
  );

export const TimelineShuffleButtonSetting: React.FC<{
  settingsKey: string;
}> = ({ settingsKey }) => {
  const dispatch = useAppDispatch();
  const visible = useShuffleButtonVisible(settingsKey);
  const handleChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      dispatch(
        changeSetting(
          ['deckShuffleButtons', settingsKey],
          event.target.checked,
        ),
      );
    },
    [dispatch, settingsKey],
  );

  return (
    <div className='deck-column-settings'>
      <label className='deck-column-settings__check'>
        <input type='checkbox' checked={visible} onChange={handleChange} />
        <FormattedMessage
          id='deck.settings.show_shuffle_button'
          defaultMessage='Show shuffle button'
        />
      </label>
    </div>
  );
};

export const TimelineShuffleButton: React.FC<{
  settingsKey: string;
  onScrollToTop?: () => void;
  onShuffle?: () => void;
  disabled?: boolean;
}> = ({ settingsKey, onScrollToTop, onShuffle, disabled }) => {
  const intl = useIntl();
  const controller = useTimelineShuffle();
  const visible = useShuffleButtonVisible(settingsKey);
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

  if (!visible || !controller?.views) return null;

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
