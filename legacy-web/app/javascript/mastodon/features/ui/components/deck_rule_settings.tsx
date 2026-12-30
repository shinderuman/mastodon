import { useCallback, useState } from 'react';

import { defineMessages, FormattedMessage, useIntl } from 'react-intl';

import type { Collection } from 'immutable';
import { fromJS } from 'immutable';

import { changeSetting } from 'mastodon/actions/settings';
import { useAppDispatch, useAppSelector } from 'mastodon/store';

import { useDeckRules, useDeckSplitView } from '../util/deck_context';
import {
  authorAndImageRuleTypes,
  expandedImageRules,
  imageTimelineRules,
  setDeckRulesEnabled,
} from '../util/deck_rules';
import type { DeckRule, DeckRuleScope, DeckRuleType } from '../util/deck_rules';

const names = defineMessages({
  expandContentWarnings: {
    id: 'deck.rules.expand_content_warnings',
    defaultMessage: 'Expand content warnings',
  },
  showGallery: {
    id: 'deck.rules.show_gallery',
    defaultMessage: 'Always show gallery media',
  },
  showAllAttachments: {
    id: 'deck.rules.show_all_attachments',
    defaultMessage: 'Always show all attachments',
  },
  stackImages: {
    id: 'deck.rules.stack_images',
    defaultMessage: 'Stack images vertically',
  },
  keepPostsRendered: {
    id: 'deck.rules.keep_posts_rendered',
    defaultMessage: 'Keep off-screen posts rendered',
  },
  hideHashtagBar: {
    id: 'deck.rules.hide_hashtag_bar',
    defaultMessage: 'Hide hashtag bar',
  },
  hideActionBar: {
    id: 'deck.rules.hide_action_bar',
    defaultMessage: 'Hide post action bar',
  },
  removeHideButtons: {
    id: 'deck.rules.remove_hide_buttons',
    defaultMessage: 'Hide media hide buttons',
  },
  removeAltLabels: {
    id: 'deck.rules.remove_alt_labels',
    defaultMessage: 'Hide media badges',
  },
  hidePostText: {
    id: 'deck.rules.hide_post_text',
    defaultMessage: 'Hide post text and content warnings',
  },
  removeArticle: {
    id: 'deck.rules.remove_article',
    defaultMessage: 'Show only media gallery or OurtAI posts',
  },
  fetchOurtAI: {
    id: 'deck.rules.fetch_ourt_ai',
    defaultMessage: 'Display OurtAI images',
  },
});

const displayRules = [
  'expandContentWarnings',
  'hidePostText',
  'showGallery',
  'showAllAttachments',
  'stackImages',
  'keepPostsRendered',
] as const;
const cleanupRules = [
  'removeHideButtons',
  'removeAltLabels',
  'hideHashtagBar',
  'hideActionBar',
  'removeArticle',
  'fetchOurtAI',
] as const;

const RuleCheckbox: React.FC<{
  type: DeckRuleType;
  rules: DeckRule[];
  disabled: boolean;
  onToggle: (type: DeckRuleType, enabled: boolean) => void;
}> = ({ type, rules, disabled, onToggle }) => {
  const intl = useIntl();
  const matching = rules.filter((rule) => rule.type === type);
  const allAccounts = matching.find((rule) => rule.accounts.length === 0);
  const partial = matching.length > 0 && !allAccounts;
  const setCheckbox = useCallback(
    (element: HTMLInputElement | null) => {
      if (element) element.indeterminate = partial;
    },
    [partial],
  );
  const toggle = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      onToggle(type, event.target.checked);
    },
    [onToggle, type],
  );

  return (
    <label className='deck-column-settings__check'>
      <input
        type='checkbox'
        ref={setCheckbox}
        checked={!!allAccounts}
        disabled={disabled}
        onChange={toggle}
      />
      <span>
        {intl.formatMessage(names[type])}
        {partial && (
          <small className='deck-rule-legacy-scope'>
            <FormattedMessage
              id='deck.rules.legacy_scope'
              defaultMessage='Selected accounts (existing setting)'
            />
          </small>
        )}
      </span>
    </label>
  );
};

export const DeckRuleSettings: React.FC<{
  uuid: string;
  splitCount: number;
}> = ({ uuid, splitCount }) => {
  const splitView = useDeckSplitView();
  const [selectedScope, setSelectedScope] = useState<DeckRuleScope>(
    splitView === null ? 'source' : 'split',
  );
  const scope =
    splitCount < 2 ||
    (selectedScope.startsWith('split:') &&
      Number(selectedScope.slice(6)) >= splitCount)
      ? 'source'
      : selectedScope;
  const rules = useDeckRules(uuid, scope);
  const hasOverride = useAppSelector(
    (state) =>
      (state.settings as Collection<string, unknown>).getIn([
        'deckRules',
        uuid,
        scope,
      ]) != null,
  );
  const inherited = scope.startsWith('split:') && !hasOverride;
  const dispatch = useAppDispatch();
  const intl = useIntl();
  const saveRules = useCallback(
    (next: DeckRule[]) => {
      dispatch(changeSetting(['deckRules', uuid, scope], fromJS(next)));
    },
    [dispatch, scope, uuid],
  );

  const changeScope = useCallback(
    (event: React.ChangeEvent<HTMLSelectElement>) => {
      setSelectedScope(event.target.value as DeckRuleScope);
    },
    [],
  );
  const toggleRule = useCallback(
    (type: DeckRuleType, enabled: boolean) => {
      saveRules(setDeckRulesEnabled(rules, [type], enabled));
    },
    [rules, saveRules],
  );
  const authorAndImagesOnly = authorAndImageRuleTypes.every((type) =>
    rules.some((rule) => rule.type === type && rule.accounts.length === 0),
  );
  const partiallyAuthorAndImagesOnly =
    !authorAndImagesOnly &&
    authorAndImageRuleTypes.some((type) =>
      rules.some((rule) => rule.type === type),
    );
  const setAuthorAndImagesCheckbox = useCallback(
    (element: HTMLInputElement | null) => {
      if (element) element.indeterminate = partiallyAuthorAndImagesOnly;
    },
    [partiallyAuthorAndImagesOnly],
  );
  const toggleAuthorAndImages = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      saveRules(
        setDeckRulesEnabled(
          rules,
          authorAndImageRuleTypes,
          event.target.checked,
        ),
      );
    },
    [rules, saveRules],
  );
  const changeInheritance = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      if (event.target.checked) {
        dispatch(changeSetting(['deckRules', uuid, scope], undefined));
      } else {
        saveRules(rules);
      }
    },
    [dispatch, rules, saveRules, scope, uuid],
  );
  const applyImagePreset = useCallback(() => {
    saveRules(
      scope === 'source' && splitCount >= 2
        ? expandedImageRules()
        : imageTimelineRules(),
    );
  }, [saveRules, scope, splitCount]);

  const renderRule = (type: DeckRuleType) => (
    <RuleCheckbox
      key={`${scope}:${type}`}
      type={type}
      rules={rules}
      disabled={inherited}
      onToggle={toggleRule}
    />
  );

  return (
    <div className='deck-column-settings deck-display-settings'>
      <div className='deck-settings-heading'>
        <h3>
          <FormattedMessage
            id='deck.rules.title'
            defaultMessage='Post display'
          />
        </h3>
        <button
          type='button'
          className='deck-settings-preset'
          disabled={inherited}
          onClick={applyImagePreset}
        >
          <FormattedMessage
            id='deck.rules.image_preset'
            defaultMessage='Image timeline preset'
          />
        </button>
      </div>
      {splitCount >= 2 && (
        <label className='deck-column-settings__field'>
          <FormattedMessage id='deck.rules.scope' defaultMessage='Apply to' />
          <select value={scope} onChange={changeScope}>
            <option value='source'>
              <FormattedMessage
                id='deck.rules.source'
                defaultMessage='Original column'
              />
            </option>
            <option value='split'>
              <FormattedMessage
                id='deck.rules.all_splits'
                defaultMessage='All split views'
              />
            </option>
            {Array.from({ length: splitCount }, (_, index) => (
              <option key={index} value={`split:${index}`}>
                {intl.formatMessage(
                  {
                    id: 'deck.rules.lane',
                    defaultMessage: 'Split view {index}',
                  },
                  { index: index + 1 },
                )}
              </option>
            ))}
          </select>
        </label>
      )}
      {scope.startsWith('split:') && (
        <label className='deck-column-settings__check'>
          <input
            type='checkbox'
            checked={inherited}
            onChange={changeInheritance}
          />
          <FormattedMessage
            id='deck.rules.inherit'
            defaultMessage='Use rules for all split views'
          />
        </label>
      )}
      <label className='deck-column-settings__check deck-display-settings__summary'>
        <input
          type='checkbox'
          ref={setAuthorAndImagesCheckbox}
          checked={authorAndImagesOnly}
          disabled={inherited}
          onChange={toggleAuthorAndImages}
        />
        <FormattedMessage
          id='deck.rules.author_and_images_only'
          defaultMessage='Show only the author and images'
        />
      </label>
      <div className='deck-display-settings__group'>
        <h4>
          <FormattedMessage
            id='deck.rules.content'
            defaultMessage='Content and media'
          />
        </h4>
        {displayRules.map(renderRule)}
      </div>
      <div className='deck-display-settings__group'>
        <h4>
          <FormattedMessage
            id='deck.rules.cleanup'
            defaultMessage='Display cleanup'
          />
        </h4>
        {cleanupRules.map(renderRule)}
      </div>
    </div>
  );
};
