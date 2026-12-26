import { useCallback, useState } from 'react';

import { defineMessages, FormattedMessage, useIntl } from 'react-intl';

import { fromJS } from 'immutable';

import { changeSetting } from 'mastodon/actions/settings';
import { useAppDispatch } from 'mastodon/store';

import { useDeckRules, useDeckSplitView } from '../util/deck_context';
import {
  deckRuleTypes,
  defaultDeckRule,
  expandedImageRules,
  imageTimelineRules,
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
  stackImages: {
    id: 'deck.rules.stack_images',
    defaultMessage: 'Stack images vertically',
  },
  keepPostsRendered: {
    id: 'deck.rules.keep_posts_rendered',
    defaultMessage: 'Keep off-screen posts rendered',
  },
  removeHideButtons: {
    id: 'deck.rules.remove_hide_buttons',
    defaultMessage: 'Hide media hide buttons',
  },
  removeAltLabels: {
    id: 'deck.rules.remove_alt_labels',
    defaultMessage: 'Hide media badges',
  },
  removeLongText: {
    id: 'deck.rules.remove_long_text',
    defaultMessage: 'Hide long leading text',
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

const RuleRow: React.FC<{
  rule: DeckRule;
  index: number;
  count: number;
  onChange: (index: number, rule: DeckRule) => void;
  onMove: (index: number, offset: number) => void;
  onRemove: (index: number) => void;
}> = ({ rule, index, count, onChange, onMove, onRemove }) => {
  const intl = useIntl();
  const handleAccounts = useCallback(
    (event: React.FocusEvent<HTMLInputElement>) => {
      const accounts = event.target.value
        .split(/[,\s]+/)
        .map((name) => name.trim())
        .filter(Boolean);
      if (accounts.join(',') !== rule.accounts.join(','))
        onChange(index, { ...rule, accounts });
    },
    [index, onChange, rule],
  );
  const handleThreshold = useCallback(
    (event: React.FocusEvent<HTMLInputElement>) => {
      const threshold = event.target.valueAsNumber;
      if (
        Number.isFinite(threshold) &&
        threshold > 0 &&
        threshold !== rule.threshold
      )
        onChange(index, { ...rule, threshold: Math.floor(threshold) });
    },
    [index, onChange, rule],
  );
  const moveUp = useCallback(() => {
    onMove(index, -1);
  }, [index, onMove]);
  const moveDown = useCallback(() => {
    onMove(index, 1);
  }, [index, onMove]);
  const remove = useCallback(() => {
    onRemove(index);
  }, [index, onRemove]);

  return (
    <div className='deck-rule-row'>
      <strong>{intl.formatMessage(names[rule.type])}</strong>
      <label>
        <FormattedMessage
          id='deck.rules.accounts'
          defaultMessage='Accounts (empty = all)'
        />
        <input
          key={rule.accounts.join(', ')}
          type='text'
          defaultValue={rule.accounts.join(', ')}
          onBlur={handleAccounts}
          placeholder='@user@example.com'
        />
      </label>
      {rule.type === 'removeLongText' && (
        <label>
          <FormattedMessage
            id='deck.rules.threshold'
            defaultMessage='Minimum text length'
          />
          <input
            key={rule.threshold}
            type='number'
            min={1}
            defaultValue={rule.threshold ?? 120}
            onBlur={handleThreshold}
          />
        </label>
      )}
      <div className='deck-rule-row__buttons'>
        <button
          type='button'
          className='text-btn'
          disabled={index === 0}
          onClick={moveUp}
        >
          <FormattedMessage id='deck.rules.up' defaultMessage='Move up' />
        </button>
        <button
          type='button'
          className='text-btn'
          disabled={index === count - 1}
          onClick={moveDown}
        >
          <FormattedMessage id='deck.rules.down' defaultMessage='Move down' />
        </button>
        <button type='button' className='text-btn' onClick={remove}>
          <FormattedMessage
            id='deck.rules.remove'
            defaultMessage='Remove rule'
          />
        </button>
      </div>
    </div>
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
  const add = useCallback(
    (event: React.ChangeEvent<HTMLSelectElement>) => {
      const type = event.target.value as DeckRuleType;
      if (deckRuleTypes.includes(type))
        saveRules([...rules, defaultDeckRule(type)]);
    },
    [rules, saveRules],
  );
  const change = useCallback(
    (index: number, rule: DeckRule) => {
      saveRules(rules.map((item, i) => (i === index ? rule : item)));
    },
    [rules, saveRules],
  );
  const move = useCallback(
    (index: number, offset: number) => {
      const next = [...rules];
      const [rule] = next.splice(index, 1);
      if (!rule) return;
      next.splice(index + offset, 0, rule);
      saveRules(next);
    },
    [rules, saveRules],
  );
  const remove = useCallback(
    (index: number) => {
      saveRules(rules.filter((_, i) => i !== index));
    },
    [rules, saveRules],
  );
  const reset = useCallback(() => {
    dispatch(changeSetting(['deckRules', uuid, scope], undefined));
  }, [dispatch, scope, uuid]);
  const applyImagePreset = useCallback(() => {
    if (splitCount >= 2) {
      dispatch(
        changeSetting(
          ['deckRules', uuid],
          fromJS({
            source: expandedImageRules(),
            split: imageTimelineRules(),
          }),
        ),
      );
    } else {
      saveRules(imageTimelineRules());
    }
  }, [dispatch, saveRules, splitCount, uuid]);

  return (
    <div className='deck-column-settings'>
      <div className='column-settings__section'>
        <FormattedMessage
          id='deck.rules.title'
          defaultMessage='Post display rules'
        />
      </div>
      {splitCount >= 2 && (
        <label>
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
      {rules.map((rule, index) => (
        <RuleRow
          key={`${scope}:${index}:${rule.type}`}
          rule={rule}
          index={index}
          count={rules.length}
          onChange={change}
          onMove={move}
          onRemove={remove}
        />
      ))}
      <label>
        <FormattedMessage id='deck.rules.add' defaultMessage='Add a rule' />
        <select value='' onChange={add}>
          <option value=''>
            <FormattedMessage id='deck.layout.none' defaultMessage='None' />
          </option>
          {deckRuleTypes.map((type) => (
            <option key={type} value={type}>
              {intl.formatMessage(names[type])}
            </option>
          ))}
        </select>
      </label>
      {scope.startsWith('split:') && (
        <button type='button' className='text-btn' onClick={reset}>
          <FormattedMessage
            id='deck.rules.inherit'
            defaultMessage='Use rules for all split views'
          />
        </button>
      )}
      <button type='button' className='text-btn' onClick={applyImagePreset}>
        <FormattedMessage
          id='deck.rules.image_preset'
          defaultMessage='Set image timeline rules'
        />
      </button>
    </div>
  );
};
