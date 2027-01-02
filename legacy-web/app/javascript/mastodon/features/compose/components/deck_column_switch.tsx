import {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import { defineMessages, FormattedMessage, useIntl } from 'react-intl';

import { useLocation } from 'react-router-dom';

import { fromJS } from 'immutable';

import MovieIcon from '@/material-icons/400-24px/movie.svg?react';
import SettingsIcon from '@/material-icons/400-24px/settings.svg?react';
import SwapIcon from '@/material-icons/400-24px/sync_alt.svg?react';
import { changeSetting } from 'mastodon/actions/settings';
import { Button } from 'mastodon/components/button';
import { Icon } from 'mastodon/components/icon';
import { useDeckColumnLabel } from 'mastodon/features/ui/util/deck_column_labels';
import {
  DeckVideoContext,
  selectDeckColumns,
  selectDeckLayout,
} from 'mastodon/features/ui/util/deck_context';
import {
  DECK_ROUTE_COLUMN,
  deckSwapTargets,
} from 'mastodon/features/ui/util/deck_layout';
import type { DeckSwapTarget } from 'mastodon/features/ui/util/deck_layout';
import { focusPreservingDeckPosition } from 'mastodon/scroll';
import { useAppDispatch, useAppSelector } from 'mastodon/store';

const messages = defineMessages({
  swap: {
    id: 'deck.swap.toggle',
    defaultMessage: 'Swap the configured columns',
  },
  settings: {
    id: 'deck.swap.settings',
    defaultMessage: 'Configure the columns to swap',
  },
  split: { id: 'deck.swap.split', defaultMessage: '{column} (split ×{count})' },
  source: { id: 'deck.swap.source', defaultMessage: '{column} (original)' },
  group: {
    id: 'deck.swap.group',
    defaultMessage: '{top} / {bottom} (stacked)',
  },
  route: { id: 'deck.swap.route', defaultMessage: 'Current view' },
  public: { id: 'column.firehose', defaultMessage: 'Live feeds' },
});

interface Draft {
  first: DeckSwapTarget | '';
  second: DeckSwapTarget | '';
}

export const DeckColumnSwitch: React.FC = () => {
  const intl = useIntl();
  const video = useContext(DeckVideoContext);
  const dispatch = useAppDispatch();
  const columns = useAppSelector(selectDeckColumns);
  const layout = useAppSelector(selectDeckLayout);
  const columnLabel = useDeckColumnLabel();
  const { pathname } = useLocation();
  const ref = useRef<HTMLDivElement>(null);
  const firstSelect = useRef<HTMLSelectElement>(null);
  const settingsButton = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Draft>({ first: '', second: '' });
  const swap = layout.swap;

  const options = useMemo(() => {
    const routeLabel = /^\/(?:deck\/)?public(?:\/|$)/.test(pathname)
      ? intl.formatMessage(messages.public)
      : intl.formatMessage(messages.route);
    const label = (uuid: string) => {
      if (uuid === DECK_ROUTE_COLUMN) return routeLabel;
      const column = columns.find((item) => item.uuid === uuid);
      return column ? columnLabel(column) : uuid;
    };
    return deckSwapTargets(columns, layout).map(({ key, slot }) => {
      let text;
      switch (slot.kind) {
        case 'column':
          text = layout.splits[slot.uuid]
            ? intl.formatMessage(messages.source, { column: label(slot.uuid) })
            : label(slot.uuid);
          break;
        case 'split':
          text = intl.formatMessage(messages.split, {
            column: label(slot.uuid),
            count: layout.splits[slot.uuid]?.count ?? 0,
          });
          break;
        case 'group':
          text = intl.formatMessage(messages.group, {
            top: label(slot.group.top),
            bottom: label(slot.group.bottom),
          });
          break;
        case 'route':
          text = routeLabel;
          break;
      }
      return { key, text };
    });
  }, [columns, columnLabel, intl, layout, pathname]);

  const validPair =
    draft.first !== draft.second &&
    options.some((option) => option.key === draft.first) &&
    options.some((option) => option.key === draft.second);
  const clearPair = !draft.first && !draft.second && !!swap;
  const close = useCallback(() => {
    setOpen(false);
    focusPreservingDeckPosition(settingsButton.current);
  }, []);
  const toggleSettings = useCallback(() => {
    if (open) {
      close();
    } else {
      setDraft({ first: swap?.first ?? '', second: swap?.second ?? '' });
      setOpen(true);
    }
  }, [close, open, swap]);
  const toggleSwap = useCallback(() => {
    if (swap)
      dispatch(
        changeSetting(
          ['deckLayout', 'swap'],
          fromJS({ ...swap, active: !swap.active }),
        ),
      );
  }, [dispatch, swap]);
  const changeTarget = useCallback(
    (event: React.ChangeEvent<HTMLSelectElement>) => {
      const field = event.target.name === 'first' ? 'first' : 'second';
      const value = event.target.value as DeckSwapTarget | '';
      setDraft((current) => ({ ...current, [field]: value }));
    },
    [],
  );
  const save = useCallback(
    (event: React.FormEvent) => {
      event.preventDefault();
      if (clearPair) {
        dispatch(changeSetting(['deckLayout', 'swap'], undefined));
      } else if (validPair && draft.first && draft.second) {
        const samePair =
          swap?.first === draft.first && swap.second === draft.second;
        dispatch(
          changeSetting(
            ['deckLayout', 'swap'],
            fromJS({ ...draft, active: samePair && swap.active }),
          ),
        );
      } else {
        return;
      }
      close();
    },
    [clearPair, close, dispatch, draft, swap, validPair],
  );

  useEffect(() => {
    if (!open) return;
    focusPreservingDeckPosition(firstSelect.current);
    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && !ref.current?.contains(event.target))
        setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        close();
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [close, open]);

  return (
    <div className='deck-column-switch' ref={ref}>
      {video && (
        <button
          type='button'
          className='deck-column-switch__button deck-column-switch__video'
          aria-label={intl.formatMessage({
            id: 'deck.video.title',
            defaultMessage: 'Video player',
          })}
          title={
            video.mode === 'hidden'
              ? intl.formatMessage({
                  id: 'deck.video.show_standard',
                  defaultMessage: 'Show 3-column video player',
                })
              : video.mode === 'standard'
                ? intl.formatMessage({
                    id: 'deck.video.show_wide',
                    defaultMessage: 'Show 4-column video player',
                  })
                : intl.formatMessage({
                    id: 'deck.video.hide',
                    defaultMessage: 'Hide video player',
                  })
          }
          aria-pressed={video.mode !== 'hidden'}
          onClick={video.toggle}
        >
          <Icon id='movie' icon={MovieIcon} />
        </button>
      )}
      <button
        type='button'
        className='deck-column-switch__button'
        aria-label={intl.formatMessage(messages.swap)}
        title={intl.formatMessage(messages.swap)}
        aria-pressed={!!swap?.active}
        disabled={!swap}
        onClick={toggleSwap}
      >
        <Icon id='exchange' icon={SwapIcon} />
      </button>
      <button
        type='button'
        className='deck-column-switch__button'
        ref={settingsButton}
        aria-label={intl.formatMessage(messages.settings)}
        title={intl.formatMessage(messages.settings)}
        aria-expanded={open}
        disabled={options.length < 2}
        onClick={toggleSettings}
      >
        <Icon id='gear' icon={SettingsIcon} />
      </button>
      {open && (
        <form
          className='deck-column-switch__popover deck-column-settings'
          onSubmit={save}
          role='dialog'
          aria-label={intl.formatMessage(messages.settings)}
        >
          <h3 className='deck-settings-heading'>
            <FormattedMessage
              id='deck.swap.title'
              defaultMessage='Column swap'
            />
          </h3>
          <label>
            <FormattedMessage
              id='deck.swap.first'
              defaultMessage='First column'
            />
            <select
              ref={firstSelect}
              name='first'
              value={draft.first}
              onChange={changeTarget}
            >
              <option value=''>
                <FormattedMessage id='deck.layout.none' defaultMessage='None' />
              </option>
              {options.map(({ key, text }) => (
                <option key={key} value={key} disabled={draft.second === key}>
                  {text}
                </option>
              ))}
            </select>
          </label>
          <label>
            <FormattedMessage
              id='deck.swap.second'
              defaultMessage='Second column'
            />
            <select name='second' value={draft.second} onChange={changeTarget}>
              <option value=''>
                <FormattedMessage id='deck.layout.none' defaultMessage='None' />
              </option>
              {options.map(({ key, text }) => (
                <option key={key} value={key} disabled={draft.first === key}>
                  {text}
                </option>
              ))}
            </select>
          </label>
          <div className='deck-column-switch__actions'>
            <Button compact secondary onClick={close}>
              <FormattedMessage
                id='confirmation_modal.cancel'
                defaultMessage='Cancel'
              />
            </Button>
            <Button compact type='submit' disabled={!validPair && !clearPair}>
              <FormattedMessage id='deck.swap.save' defaultMessage='Save' />
            </Button>
          </div>
        </form>
      )}
    </div>
  );
};
