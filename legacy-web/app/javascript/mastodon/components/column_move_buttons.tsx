import { useCallback, useContext } from 'react';

import { defineMessages, useIntl } from 'react-intl';

import { fromJS } from 'immutable';

import ChevronLeftIcon from '@/material-icons/400-24px/chevron_left.svg?react';
import ChevronRightIcon from '@/material-icons/400-24px/chevron_right.svg?react';
import { moveColumn } from 'mastodon/actions/columns';
import { changeSetting } from 'mastodon/actions/settings';
import { Icon } from 'mastodon/components/icon';
import { useAppDispatch, useAppSelector } from 'mastodon/store';

import {
  DeckRouteContext,
  selectDeckColumns,
  selectDeckLayout,
} from '../features/ui/util/deck_context';
import {
  deckGroupAnchor,
  deckSwapTargets,
  moveDeckColumn,
  moveDeckRoute,
} from '../features/ui/util/deck_layout';

const messages = defineMessages({
  moveLeft: {
    id: 'column_header.moveLeft_settings',
    defaultMessage: 'Move column to the left',
  },
  moveRight: {
    id: 'column_header.moveRight_settings',
    defaultMessage: 'Move column to the right',
  },
});

export const ColumnMoveButtons: React.FC<{
  onMove?: (direction: number) => void;
}> = ({ onMove }) => {
  const intl = useIntl();
  const isRoute = useContext(DeckRouteContext);
  const dispatch = useAppDispatch();
  const columns = useAppSelector(selectDeckColumns);
  const layout = useAppSelector(selectDeckLayout);
  const routeSlot = isRoute
    ? deckSwapTargets(columns, layout).find(({ key }) => key === 'route')?.slot
    : undefined;
  const anchor =
    routeSlot?.kind === 'group' ? deckGroupAnchor(routeSlot.group) : undefined;
  const left = isRoute && !anchor ? moveDeckRoute(columns, layout, -1) : layout;
  const right = isRoute && !anchor ? moveDeckRoute(columns, layout, 1) : layout;
  const canMoveGroup = (direction: -1 | 1) =>
    !!anchor &&
    moveDeckColumn(columns, layout, anchor, direction).some(
      (uuid, index) => uuid !== columns[index]?.uuid,
    );
  const canMoveLeft = !isRoute || (anchor ? canMoveGroup(-1) : left !== layout);
  const canMoveRight =
    !isRoute || (anchor ? canMoveGroup(1) : right !== layout);

  const move = useCallback(
    (direction: -1 | 1) => {
      if (isRoute) {
        if (anchor) {
          dispatch(moveColumn(anchor, direction));
          return;
        }
        const next = direction === -1 ? left : right;
        if (next !== layout)
          dispatch(changeSetting(['deckLayout'], fromJS(next)));
      } else {
        onMove?.(direction);
      }
    },
    [anchor, dispatch, isRoute, layout, left, onMove, right],
  );
  const moveLeft = useCallback(() => {
    move(-1);
  }, [move]);
  const moveRight = useCallback(() => {
    move(1);
  }, [move]);

  return (
    <div className='column-header__setting-arrows'>
      <button
        title={intl.formatMessage(messages.moveLeft)}
        aria-label={intl.formatMessage(messages.moveLeft)}
        className='icon-button column-header__setting-btn'
        onClick={moveLeft}
        disabled={!canMoveLeft}
        type='button'
      >
        <Icon id='chevron-left' icon={ChevronLeftIcon} />
      </button>
      <button
        title={intl.formatMessage(messages.moveRight)}
        aria-label={intl.formatMessage(messages.moveRight)}
        className='icon-button column-header__setting-btn'
        onClick={moveRight}
        disabled={!canMoveRight}
        type='button'
      >
        <Icon id='chevron-right' icon={ChevronRightIcon} />
      </button>
    </div>
  );
};
