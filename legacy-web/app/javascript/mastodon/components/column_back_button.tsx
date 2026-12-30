import { useCallback, useContext, useState } from 'react';

import { FormattedMessage, useIntl } from 'react-intl';

import ArrowBackIcon from '@/material-icons/400-24px/arrow_back.svg?react';
import UnfoldLessIcon from '@/material-icons/400-24px/unfold_less.svg?react';
import UnfoldMoreIcon from '@/material-icons/400-24px/unfold_more.svg?react';
import { Icon } from 'mastodon/components/icon';
import { DeckColumnSettings } from 'mastodon/features/ui/components/deck_column_settings';
import { DeckScrollSetting } from 'mastodon/features/ui/components/deck_scroll_setting';
import { getColumnSkipLinkId } from 'mastodon/features/ui/components/skip_links';
import { ButtonInTabsBar } from 'mastodon/features/ui/util/columns_context';
import { useIdentity } from 'mastodon/identity_context';

import {
  DeckRouteContext,
  useColumnIndexContext,
  useDeckColumn,
} from '../features/ui/util/deck_context';
import { DECK_ROUTE_COLUMN } from '../features/ui/util/deck_layout';
import { useTimelineShuffle } from '../features/ui/util/timeline_shuffle_context';

import { ColumnMoveButtons } from './column_move_buttons';
import { useAppHistory } from './router';
import {
  TimelineShuffleButton,
  TimelineShuffleButtonSetting,
} from './timeline_shuffle_button';

type OnClickCallback = () => void;

function useHandleClick(onClick?: OnClickCallback) {
  const history = useAppHistory();

  return useCallback(() => {
    if (onClick) {
      onClick();
    } else if (history.location.state?.fromMastodon) {
      history.goBack();
    } else {
      history.push('/');
    }
  }, [history, onClick]);
}

export const ColumnBackButton: React.FC<{ onClick?: OnClickCallback }> = ({
  onClick,
}) => {
  const handleClick = useHandleClick(onClick);
  const columnIndex = useColumnIndexContext();
  const shuffle = useTimelineShuffle();
  const deck = useDeckColumn();
  const isRoute = useContext(DeckRouteContext);
  const history = useAppHistory();
  const { signedIn } = useIdentity();
  const intl = useIntl();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const settingsKey =
    deck?.uuid ??
    `route:${history.location.pathname.replace(/^\/deck(?=\/)/, '')}`;
  const toggleSettings = useCallback(() => {
    setSettingsOpen((open) => !open);
  }, []);
  const settingsLabel = intl.formatMessage(
    settingsOpen
      ? { id: 'column_header.hide_settings', defaultMessage: 'Hide settings' }
      : { id: 'column_header.show_settings', defaultMessage: 'Show settings' },
  );

  const component = (
    <button
      onClick={handleClick}
      id={getColumnSkipLinkId(columnIndex)}
      className='column-back-button'
      type='button'
    >
      <Icon
        id='chevron-left'
        icon={ArrowBackIcon}
        className='column-back-button__icon'
      />
      <FormattedMessage id='column_back_button.label' defaultMessage='Back' />
    </button>
  );

  return (
    <ButtonInTabsBar>
      {signedIn && (shuffle?.views || isRoute) ? (
        <>
          <div className='column-header column-back-button-row'>
            {component}
            <div className='column-header__buttons'>
              <TimelineShuffleButton settingsKey={settingsKey} />
              <button
                type='button'
                className='column-header__button'
                aria-expanded={settingsOpen}
                aria-label={settingsLabel}
                title={settingsLabel}
                onClick={toggleSettings}
              >
                <Icon
                  id='sliders'
                  icon={settingsOpen ? UnfoldLessIcon : UnfoldMoreIcon}
                />
              </button>
            </div>
          </div>
          {settingsOpen && (
            <div className='column-header__collapsible deck-settings-extension'>
              {isRoute && deck && shuffle?.views ? (
                <DeckScrollSetting uuid={deck.uuid} />
              ) : null}
              {shuffle?.views ? (
                <TimelineShuffleButtonSetting settingsKey={settingsKey} />
              ) : null}
              {isRoute && (
                <>
                  <DeckColumnSettings
                    uuid={DECK_ROUTE_COLUMN}
                    columnType='ROUTE'
                  />
                  <div className='column-header__advanced-buttons'>
                    <ColumnMoveButtons />
                  </div>
                </>
              )}
            </div>
          )}
        </>
      ) : (
        component
      )}
    </ButtonInTabsBar>
  );
};
