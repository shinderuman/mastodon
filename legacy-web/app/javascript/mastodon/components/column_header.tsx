import { useCallback, useState } from 'react';

import { FormattedMessage, defineMessages, useIntl } from 'react-intl';

import classNames from 'classnames';

import AddIcon from '@/material-icons/400-24px/add.svg?react';
import ArrowBackIcon from '@/material-icons/400-24px/arrow_back.svg?react';
import ChevronLeftIcon from '@/material-icons/400-24px/chevron_left.svg?react';
import ChevronRightIcon from '@/material-icons/400-24px/chevron_right.svg?react';
import CloseIcon from '@/material-icons/400-24px/close.svg?react';
import UnfoldLessIcon from '@/material-icons/400-24px/unfold_less.svg?react';
import UnfoldMoreIcon from '@/material-icons/400-24px/unfold_more.svg?react';
import type { IconProp } from 'mastodon/components/icon';
import { Icon } from 'mastodon/components/icon';
import { DeckColumnSettings } from 'mastodon/features/ui/components/deck_column_settings';
import { DeckRuleSettings } from 'mastodon/features/ui/components/deck_rule_settings';
import { PrivateBlueskySettings } from 'mastodon/features/ui/components/private_bluesky_settings';
import { TagDiscoverySettings } from 'mastodon/features/ui/components/tag_discovery_settings';
import { TagVisibilitySettings } from 'mastodon/features/ui/components/tag_visibility_settings';
import { ButtonInTabsBar } from 'mastodon/features/ui/util/columns_context';
import {
  useColumnIndexContext,
  useDeckColumn,
  useDeckSplitView,
} from 'mastodon/features/ui/util/deck_context';
import { canSplitColumn } from 'mastodon/features/ui/util/deck_layout';
import { useTimelineShuffle } from 'mastodon/features/ui/util/timeline_shuffle_context';
import { expandedHashtagTimeline } from 'mastodon/hashtag_timeline';
import { useIdentity } from 'mastodon/identity_context';
import { privateBlueskyFeed, tagDiscovery } from 'mastodon/initial_state';
import { scrollTop } from 'mastodon/scroll';

import { getColumnSkipLinkId } from '../features/ui/components/skip_links';

import { NavigationFocusTarget } from './navigation_focus_target';
import { useAppHistory } from './router';
import {
  TimelineShuffleButton,
  TimelineShuffleButtonSetting,
} from './timeline_shuffle_button';

export const messages = defineMessages({
  show: { id: 'column_header.show_settings', defaultMessage: 'Show settings' },
  hide: { id: 'column_header.hide_settings', defaultMessage: 'Hide settings' },
  moveLeft: {
    id: 'column_header.moveLeft_settings',
    defaultMessage: 'Move column to the left',
  },
  moveRight: {
    id: 'column_header.moveRight_settings',
    defaultMessage: 'Move column to the right',
  },
  back: { id: 'column_back_button.label', defaultMessage: 'Back' },
});

const BackButton: React.FC<{
  hasTitle: boolean;
}> = ({ hasTitle }) => {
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
      onClick={handleBackClick}
      className={classNames('column-header__back-button', {
        compact: hasTitle,
      })}
      id={!hasTitle ? getColumnSkipLinkId(columnIndex) : undefined}
      aria-label={intl.formatMessage(messages.back)}
      type='button'
    >
      <Icon
        id='chevron-left'
        icon={ArrowBackIcon}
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
  children?: React.ReactNode;
  className?: string;
  pinned?: boolean;
  multiColumn?: boolean;
  extraButton?: React.ReactNode;
  showBackButton?: boolean;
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
  discovery: { id: 'deck.settings.discovery', defaultMessage: 'Auto-follow' },
});

export const ColumnHeader: React.FC<Props> = ({
  title,
  icon,
  iconComponent,
  active,
  children,
  className,
  pinned,
  multiColumn,
  extraButton,
  showBackButton,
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
  const shuffleController = useTimelineShuffle();
  const shuffleSettingsKey =
    deck?.uuid ??
    `route:${history.location.pathname.replace(/^\/deck(?=\/)/, '')}`;
  const showShuffleSetting = signedIn && !!shuffleController?.views;
  const showDeckSettings = !!(multiColumn && pinned && deck);
  const showDeckRules = !!(
    deck &&
    (deck.columnType === 'ROUTE' ||
      (multiColumn && pinned && canSplitColumn(deck.columnType)))
  );
  const showDisplaySettings = showDeckRules || showShuffleSetting;
  const showBlueskySettings =
    showDeckSettings &&
    deck.columnType === 'HASHTAG' &&
    privateBlueskyFeed &&
    deck.tag?.toLowerCase() === expandedHashtagTimeline.tag.toLowerCase();
  const showDiscoverySettings =
    showDeckSettings && tagDiscovery && deck.columnType === 'HASHTAG';
  const [collapsed, setCollapsed] = useState(true);
  const [animating, setAnimating] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('standard');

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

  const handleMoveLeft = useCallback(() => {
    onMove?.(-1);
  }, [onMove]);

  const handleMoveRight = useCallback(() => {
    onMove?.(1);
  }, [onMove]);

  const handleTransitionEnd = useCallback(() => {
    setAnimating(false);
  }, [setAnimating]);

  const handlePin = useCallback(() => {
    if (!pinned) {
      history.replace('/');
    }

    onPin?.();
  }, [history, pinned, onPin]);

  const wrapperClassName = classNames('column-header__wrapper', className, {
    active,
  });

  const headingClassName = classNames('column-header', {
    active,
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

    moveButtons = splitView === null && (
      <div className='column-header__setting-arrows'>
        <button
          title={intl.formatMessage(messages.moveLeft)}
          aria-label={intl.formatMessage(messages.moveLeft)}
          className='icon-button column-header__setting-btn'
          onClick={handleMoveLeft}
          type='button'
        >
          <Icon id='chevron-left' icon={ChevronLeftIcon} />
        </button>
        <button
          title={intl.formatMessage(messages.moveRight)}
          aria-label={intl.formatMessage(messages.moveRight)}
          className='icon-button column-header__setting-btn'
          onClick={handleMoveRight}
          type='button'
        >
          <Icon id='chevron-right' icon={ChevronRightIcon} />
        </button>
      </div>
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

  if (
    !pinned &&
    ((multiColumn && history.location.state?.fromMastodon) || showBackButton)
  ) {
    backButton = <BackButton hasTitle={!!title} />;
  }

  const standardContent = (
    <>
      {children && (
        <div className='column-header__collapsible__extra'>{children}</div>
      )}
      {multiColumn && (Boolean(pinButton) || Boolean(moveButtons)) && (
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
          </button>
        ))}
      </div>
      <div
        className='deck-settings-standard'
        hidden={activeSettingsTab !== 'standard'}
      >
        {standardContent}
      </div>
      {showDeckSettings && (
        <div
          className='column-header__collapsible__extra deck-settings-extension'
          hidden={activeSettingsTab !== 'layout'}
        >
          <DeckColumnSettings uuid={deck.uuid} columnType={deck.columnType} />
        </div>
      )}
      {showDisplaySettings && (
        <div
          className='column-header__collapsible__extra deck-settings-extension'
          hidden={activeSettingsTab !== 'display'}
        >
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
            <PrivateBlueskySettings />
          </div>
        </div>
      )}
      {showDiscoverySettings && (
        <div
          className='column-header__collapsible__extra deck-settings-extension'
          hidden={activeSettingsTab !== 'discovery'}
        >
          <TagDiscoverySettings columnUuid={deck.uuid} />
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
      (multiColumn && onPin))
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
