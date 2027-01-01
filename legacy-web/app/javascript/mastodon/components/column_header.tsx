import { useCallback, useContext, useState } from 'react';

import { FormattedMessage, defineMessages, useIntl } from 'react-intl';

import classNames from 'classnames';

import AddIcon from '@/material-icons/400-24px/add.svg?react';
import ArrowBackIcon from '@/material-icons/400-24px/arrow_back.svg?react';
import CloseIcon from '@/material-icons/400-24px/close.svg?react';
import UnfoldLessIcon from '@/material-icons/400-24px/unfold_less.svg?react';
import UnfoldMoreIcon from '@/material-icons/400-24px/unfold_more.svg?react';
import type { IconProp } from 'mastodon/components/icon';
import { Icon } from 'mastodon/components/icon';
import { DeckColumnSettings } from 'mastodon/features/ui/components/deck_column_settings';
import { DeckRuleSettings } from 'mastodon/features/ui/components/deck_rule_settings';
import { DeckScrollSetting } from 'mastodon/features/ui/components/deck_scroll_setting';
import { PrivateBlueskySettings } from 'mastodon/features/ui/components/private_bluesky_settings';
import { TagDiscoverySettings } from 'mastodon/features/ui/components/tag_discovery_settings';
import { TagVisibilitySettings } from 'mastodon/features/ui/components/tag_visibility_settings';
import { ButtonInTabsBar } from 'mastodon/features/ui/util/columns_context';
import {
  DeckRouteContext,
  useColumnIndexContext,
  useDeckColumn,
  useDeckSplitView,
} from 'mastodon/features/ui/util/deck_context';
import {
  canSplitColumn,
  DECK_ROUTE_COLUMN,
} from 'mastodon/features/ui/util/deck_layout';
import { deckScrollScope } from 'mastodon/features/ui/util/deck_scroll';
import { useTimelineShuffle } from 'mastodon/features/ui/util/timeline_shuffle_context';
import { expandedHashtagTimeline } from 'mastodon/hashtag_timeline';
import { useIdentity } from 'mastodon/identity_context';
import { privateBlueskyFeed, tagDiscovery } from 'mastodon/initial_state';
import { scrollTop } from 'mastodon/scroll';

import { getColumnSkipLinkId } from '../features/ui/components/skip_links';

import { ColumnMoveButtons } from './column_move_buttons';
import { NavigationFocusTarget } from './navigation_focus_target';
import { useAppHistory } from './router';
import {
  TimelineShuffleButton,
  TimelineShuffleButtonSetting,
} from './timeline_shuffle_button';

export const messages = defineMessages({
  show: { id: 'column_header.show_settings', defaultMessage: 'Show settings' },
  hide: { id: 'column_header.hide_settings', defaultMessage: 'Hide settings' },
  back: { id: 'column_back_button.label', defaultMessage: 'Back' },
  close: { id: 'lightbox.close', defaultMessage: 'Close' },
});

const BackButton: React.FC<{
  hasTitle: boolean;
  onClose?: () => void;
}> = ({ hasTitle, onClose }) => {
  const history = useAppHistory();
  const intl = useIntl();
  const columnIndex = useColumnIndexContext();

  const handleBackClick = useCallback(() => {
    if (history.location.state?.fromMastodon) {
      history.goBack();
    } else {
      history.push('/');
    }
  }, [history]);

  return (
    <button
      onClick={onClose ?? handleBackClick}
      className={classNames('column-header__back-button', {
        compact: hasTitle,
      })}
      id={!hasTitle ? getColumnSkipLinkId(columnIndex) : undefined}
      aria-label={intl.formatMessage(onClose ? messages.close : messages.back)}
      type='button'
    >
      <Icon
        id='chevron-left'
        icon={onClose ? CloseIcon : ArrowBackIcon}
        className='column-back-button__icon'
      />
      {!hasTitle && (
        <FormattedMessage id='column_back_button.label' defaultMessage='Back' />
      )}
    </button>
  );
};

export interface Props {
  title?: React.ReactNode;
  icon?: string;
  iconComponent?: IconProp;
  active?: boolean;
  unreadCount?: number;
  children?: React.ReactNode;
  className?: string;
  pinned?: boolean;
  multiColumn?: boolean;
  extraButton?: React.ReactNode;
  showBackButton?: boolean;
  onClose?: () => void;
  placeholder?: boolean;
  appendContent?: React.ReactNode;
  collapseIssues?: boolean;
  onClick?: () => void;
  onMove?: (arg0: number) => void;
  onPin?: () => void;
  onShuffle?: () => void;
  shuffleDisabled?: boolean;
}

type SettingsTab = 'standard' | 'layout' | 'display' | 'bluesky' | 'discovery';

const settingsTabs = defineMessages({
  standard: { id: 'deck.settings.standard', defaultMessage: 'Standard' },
  layout: { id: 'deck.settings.layout', defaultMessage: 'Layout' },
  display: { id: 'deck.settings.display', defaultMessage: 'Display' },
  bluesky: { id: 'deck.settings.bluesky', defaultMessage: 'Bluesky' },
  discovery: { id: 'deck.settings.discovery', defaultMessage: 'Follow Bot' },
});

export const ColumnHeader: React.FC<Props> = ({
  title,
  icon,
  iconComponent,
  active,
  unreadCount,
  children,
  className,
  pinned,
  multiColumn,
  extraButton,
  showBackButton,
  onClose,
  placeholder,
  appendContent,
  collapseIssues,
  onClick,
  onMove,
  onPin,
  onShuffle,
  shuffleDisabled,
}) => {
  const intl = useIntl();
  const { signedIn } = useIdentity();
  const history = useAppHistory();
  const deck = useDeckColumn();
  const splitView = useDeckSplitView();
  const isRoute = useContext(DeckRouteContext) && !pinned;
  const shuffleController = useTimelineShuffle();
  const shuffleSettingsKey =
    deck?.uuid ??
    `route:${history.location.pathname.replace(/^\/deck(?=\/)/, '')}`;
  const showShuffleSetting = signedIn && !!shuffleController?.views;
  const layoutColumn = isRoute
    ? { uuid: DECK_ROUTE_COLUMN, columnType: 'ROUTE' }
    : multiColumn && pinned
      ? deck
      : null;
  const showDeckSettings = !!layoutColumn;
  const showDeckRules = !!(
    deck &&
    (deck.columnType === 'ROUTE' ||
      (multiColumn && pinned && canSplitColumn(deck.columnType)))
  );
  const showScrollSetting = !!(
    signedIn &&
    multiColumn &&
    deck &&
    (showDeckRules || ['NOTIFICATIONS', 'DIRECT'].includes(deck.columnType))
  );
  const showDisplaySettings =
    showDeckRules || showShuffleSetting || showScrollSetting;
  const showBlueskySettings =
    showDeckSettings &&
    deck?.columnType === 'HASHTAG' &&
    privateBlueskyFeed &&
    deck.tag?.toLowerCase() === expandedHashtagTimeline.tag.toLowerCase();
  const showDiscoverySettings =
    showDeckSettings && tagDiscovery && deck?.columnType === 'HASHTAG';
  const [collapsed, setCollapsed] = useState(true);
  const [animating, setAnimating] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('standard');
  const [blueskyPending, setBlueskyPending] = useState<number>();
  const [followPending, setFollowPending] = useState<number>();
  const pendingByTab = { bluesky: blueskyPending, discovery: followPending };

  const selectSettings = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      setSettingsTab(event.currentTarget.value as SettingsTab);
    },
    [],
  );

  const handleToggleClick = useCallback(
    (e: React.MouseEvent) => {
      e.stopPropagation();
      setCollapsed((value) => !value);
      setAnimating(true);
    },
    [setCollapsed, setAnimating],
  );

  const handleTitleClick = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      if (splitView !== null) {
        const scrollable = event.currentTarget
          .closest('.column')
          ?.querySelector('.scrollable');
        if (scrollable) scrollTop(scrollable);
      } else {
        onClick?.();
      }
    },
    [onClick, splitView],
  );

  const handleTransitionEnd = useCallback(() => {
    setAnimating(false);
  }, [setAnimating]);

  const handlePin = useCallback(() => {
    if (!pinned) {
      history.replace('/');
    }

    onPin?.();
  }, [history, pinned, onPin]);

  const scopedUnread = deck?.unreadCounts?.get(deckScrollScope(splitView));
  const viewUnreadCount = scopedUnread ?? unreadCount;
  const viewUnread =
    scopedUnread !== undefined
      ? scopedUnread > 0
      : active &&
        (!deck?.count ||
          deck.scrollPositions.get(deckScrollScope(splitView)) !== true);
  const wrapperClassName = classNames('column-header__wrapper', className, {
    active: viewUnread,
  });

  const headingClassName = classNames('column-header', {
    active: viewUnread,
  });

  const collapsibleClassName = classNames('column-header__collapsible', {
    collapsed,
    animating,
  });

  const collapsibleButtonClassName = classNames('column-header__button', {
    active: !collapsed,
  });

  let pinButton, moveButtons, backButton, collapseButton;

  if (multiColumn && pinned) {
    pinButton = (
      <button
        className='text-btn column-header__setting-btn'
        onClick={handlePin}
        type='button'
      >
        <Icon id='times' icon={CloseIcon} />{' '}
        <FormattedMessage id='column_header.unpin' defaultMessage='Unpin' />
      </button>
    );
  } else if (multiColumn && onPin) {
    pinButton = (
      <button
        className='text-btn column-header__setting-btn'
        onClick={handlePin}
        type='button'
      >
        <Icon id='plus' icon={AddIcon} />{' '}
        <FormattedMessage id='column_header.pin' defaultMessage='Pin' />
      </button>
    );
  }

  if (splitView === null && ((multiColumn && pinned) || isRoute)) {
    moveButtons = <ColumnMoveButtons onMove={onMove} />;
  }

  if (
    !pinned &&
    ((multiColumn && history.location.state?.fromMastodon) ||
      showBackButton ||
      onClose)
  ) {
    backButton = <BackButton hasTitle={!!title} onClose={onClose} />;
  }

  const standardContent = (
    <>
      {children && (
        <div className='column-header__collapsible__extra'>{children}</div>
      )}
      {(multiColumn || isRoute) &&
        (Boolean(pinButton) || Boolean(moveButtons)) && (
          <div className='column-header__advanced-buttons'>
            {pinButton}
            {moveButtons}
          </div>
        )}
    </>
  );
  const hasStandard =
    Boolean(children) || Boolean(pinButton) || Boolean(moveButtons);
  const hasExtension =
    showDeckSettings ||
    showDisplaySettings ||
    showBlueskySettings ||
    showDiscoverySettings;
  const availableTabs: SettingsTab[] = [];
  if (hasStandard) availableTabs.push('standard');
  if (showDeckSettings) availableTabs.push('layout');
  if (showDisplaySettings) availableTabs.push('display');
  if (showBlueskySettings) availableTabs.push('bluesky');
  if (showDiscoverySettings) availableTabs.push('discovery');
  const activeSettingsTab = availableTabs.includes(settingsTab)
    ? settingsTab
    : availableTabs[0];
  const collapsedContent = hasExtension ? (
    <>
      <div
        className='deck-settings-tabs'
        role='group'
        aria-label={intl.formatMessage(messages.show)}
      >
        {availableTabs.map((tab) => (
          <button
            type='button'
            key={tab}
            value={tab}
            aria-pressed={activeSettingsTab === tab}
            onClick={selectSettings}
          >
            <FormattedMessage {...settingsTabs[tab]} />
            {(tab === 'bluesky' || tab === 'discovery') &&
              !!pendingByTab[tab] && (
                <span className='deck-settings-tabs__badge'>
                  {intl.formatNumber(pendingByTab[tab] ?? 0)}
                </span>
              )}
          </button>
        ))}
      </div>
      <div
        className='deck-settings-standard'
        hidden={activeSettingsTab !== 'standard'}
      >
        {standardContent}
      </div>
      {layoutColumn && (
        <div
          className='column-header__collapsible__extra deck-settings-extension'
          hidden={activeSettingsTab !== 'layout'}
        >
          <DeckColumnSettings
            uuid={layoutColumn.uuid}
            columnType={layoutColumn.columnType}
          />
        </div>
      )}
      {showDisplaySettings && (
        <div
          className='column-header__collapsible__extra deck-settings-extension'
          hidden={activeSettingsTab !== 'display'}
        >
          {showScrollSetting && <DeckScrollSetting uuid={deck.uuid} />}
          {showShuffleSetting && (
            <TimelineShuffleButtonSetting settingsKey={shuffleSettingsKey} />
          )}
          {showDiscoverySettings && activeSettingsTab === 'display' && (
            <TagVisibilitySettings columnUuid={deck.uuid} />
          )}
          {showDeckRules && (
            <DeckRuleSettings uuid={deck.uuid} splitCount={deck.count} />
          )}
        </div>
      )}
      {showBlueskySettings && (
        <div
          className='column-header__collapsible__extra deck-settings-extension'
          hidden={activeSettingsTab !== 'bluesky'}
        >
          <div className='deck-column-settings'>
            <PrivateBlueskySettings
              columnUuid={deck.uuid}
              onPendingCountChange={setBlueskyPending}
            />
          </div>
        </div>
      )}
      {showDiscoverySettings && (
        <div
          className='column-header__collapsible__extra deck-settings-extension'
          hidden={activeSettingsTab !== 'discovery'}
        >
          <TagDiscoverySettings
            columnUuid={deck.uuid}
            onPendingCountChange={setFollowPending}
          />
        </div>
      )}
    </>
  ) : (
    standardContent
  );

  if (
    signedIn &&
    (children ||
      showDeckSettings ||
      showDisplaySettings ||
      (multiColumn && onPin) ||
      isRoute)
  ) {
    collapseButton = (
      <button
        className={collapsibleButtonClassName}
        title={intl.formatMessage(collapsed ? messages.show : messages.hide)}
        aria-label={intl.formatMessage(
          collapsed ? messages.show : messages.hide,
        )}
        onClick={handleToggleClick}
        type='button'
      >
        <i className='icon-with-badge'>
          <Icon
            id='sliders'
            icon={collapsed ? UnfoldMoreIcon : UnfoldLessIcon}
          />
          {collapseIssues && <i className='icon-with-badge__issue-badge' />}
        </i>
      </button>
    );
  }

  const hasIcon = icon && iconComponent;
  // eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing
  const hasTitle = (hasIcon || backButton) && title;
  const columnIndex = useColumnIndexContext();

  const titleContents = (
    <>
      {!backButton && hasIcon && (
        <Icon id={icon} icon={iconComponent} className='column-header__icon' />
      )}
      <span className='column-header__text'>{title}</span>
      {viewUnread && !!viewUnreadCount && (
        <span
          className='column-header__unread-count'
          title={intl.formatMessage(
            {
              id: 'load_pending',
              defaultMessage:
                '{count, plural, one {# new item} other {# new items}}',
            },
            { count: viewUnreadCount },
          )}
        >
          {intl.formatNumber(viewUnreadCount)}
        </span>
      )}
    </>
  );

  const titleClassNames = classNames('column-header__title', {
    'column-header__title--with-back-button': !!backButton,
  });

  const component = (
    <div className={wrapperClassName}>
      <div className={headingClassName}>
        {backButton}
        {hasTitle && (
          <NavigationFocusTarget
            as='h1'
            className='column-header__title-wrapper'
          >
            {onClick ? (
              <button
                onClick={handleTitleClick}
                className={titleClassNames}
                type='button'
                id={getColumnSkipLinkId(columnIndex)}
              >
                {titleContents}
              </button>
            ) : (
              <span
                className={titleClassNames}
                tabIndex={-1}
                id={getColumnSkipLinkId(columnIndex)}
              >
                {titleContents}
              </span>
            )}
          </NavigationFocusTarget>
        )}

        <div className='column-header__buttons'>
          {showShuffleSetting && (
            <TimelineShuffleButton
              settingsKey={shuffleSettingsKey}
              onScrollToTop={onClick}
              onShuffle={onShuffle}
              disabled={shuffleDisabled}
            />
          )}
          {extraButton}
          {collapseButton}
        </div>
      </div>

      <div
        className={collapsibleClassName}
        tabIndex={collapsed ? -1 : undefined}
        onTransitionEnd={handleTransitionEnd}
      >
        <div className='column-header__collapsible-inner'>
          {(!collapsed || animating) && collapsedContent}
        </div>
      </div>

      {appendContent}
    </div>
  );

  if (placeholder) {
    return component;
  } else {
    return <ButtonInTabsBar>{component}</ButtonInTabsBar>;
  }
};

// eslint-disable-next-line import/no-default-export
export default ColumnHeader;
