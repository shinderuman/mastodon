import { useCallback } from 'react';

import { defineMessages, FormattedMessage, useIntl } from 'react-intl';

import { fromJS } from 'immutable';

import { changeSetting } from 'mastodon/actions/settings';
import { useAppDispatch, useAppSelector } from 'mastodon/store';

import { selectDeckColumns, selectDeckLayout } from '../util/deck_context';
import {
  canSplitColumn,
  deckGroupAnchor,
  defaultSplit,
} from '../util/deck_layout';
import type { DeckLayout, DeckColumnSplit } from '../util/deck_layout';

const columnNames = defineMessages({
  COMPOSE: { id: 'deck.column.compose', defaultMessage: 'Compose' },
  HOME: { id: 'column.home', defaultMessage: 'Home' },
  NOTIFICATIONS: {
    id: 'column.notifications',
    defaultMessage: 'Notifications',
  },
  PUBLIC: { id: 'column.public', defaultMessage: 'Federated timeline' },
  REMOTE: { id: 'deck.column.remote', defaultMessage: 'Other servers' },
  COMMUNITY: { id: 'column.community', defaultMessage: 'Local timeline' },
  DIRECT: { id: 'column.direct', defaultMessage: 'Private mentions' },
  FAVOURITES: { id: 'column.favourites', defaultMessage: 'Favorites' },
  BOOKMARKS: { id: 'column.bookmarks', defaultMessage: 'Bookmarks' },
  DIRECTORY: { id: 'column.directory', defaultMessage: 'Browse profiles' },
});

export const DeckColumnSettings: React.FC<{
  uuid: string;
  columnType: string;
}> = ({ uuid, columnType }) => {
  const columns = useAppSelector(selectDeckColumns);
  const layout = useAppSelector(selectDeckLayout);
  const lists = useAppSelector((state) => state.lists);
  const intl = useIntl();
  const dispatch = useAppDispatch();

  const group = layout.groups.find(
    ({ top, bottom }) => top === uuid || bottom === uuid,
  );
  const split = layout.splits[uuid];
  const partner = group ? (group.top === uuid ? group.bottom : group.top) : '';
  const eligibleColumns = columns.filter((column) => {
    const otherSplit = layout.splits[column.uuid];
    return (
      column.uuid !== uuid &&
      (column.uuid === partner ||
        (!layout.groups.some(
          ({ top, bottom }) => top === column.uuid || bottom === column.uuid,
        ) &&
          (!otherSplit || (otherSplit.showSource && !otherSplit.sourceAtEnd))))
    );
  });

  const columnLabel = (column: (typeof columns)[number]) => {
    if (column.id === 'HASHTAG') return `#${column.params?.id ?? ''}`;
    if (column.id === 'LIST') {
      const title = lists.getIn([column.params?.id, 'title']);
      return typeof title === 'string' ? title : (column.params?.id ?? '');
    }
    return column.id in columnNames
      ? intl.formatMessage(columnNames[column.id as keyof typeof columnNames])
      : column.id;
  };

  const save = useCallback(
    (next: DeckLayout) => {
      dispatch(changeSetting(['deckLayout'], fromJS(next)));
    },
    [dispatch],
  );
  const saveGroups = useCallback(
    (groups: DeckLayout['groups']) => {
      save({ ...layout, groups });
    },
    [layout, save],
  );
  const saveSplit = useCallback(
    (value?: DeckColumnSplit) => {
      const splits = value
        ? { ...layout.splits, [uuid]: value }
        : Object.fromEntries(
            Object.entries(layout.splits).filter(([id]) => id !== uuid),
          );
      save({ ...layout, splits });
    },
    [layout, save, uuid],
  );

  const handleCombine = useCallback(
    (event: React.ChangeEvent<HTMLSelectElement>) => {
      const groups = layout.groups.filter((item) => item !== group);
      const bottom = event.target.value;
      if (bottom) groups.push({ top: uuid, bottom, topPercent: 50 });
      saveGroups(groups);
    },
    [group, layout, saveGroups, uuid],
  );
  const handleSwap = useCallback(() => {
    if (!group) return;
    saveGroups(
      layout.groups.map((item) =>
        item === group
          ? {
              top: group.bottom,
              bottom: group.top,
              topPercent: 100 - group.topPercent,
              anchor: deckGroupAnchor(group),
            }
          : item,
      ),
    );
  }, [group, layout, saveGroups]);
  const handleHeight = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      const topPercent = event.target.valueAsNumber;
      if (group && topPercent >= 10 && topPercent <= 90)
        saveGroups(
          layout.groups.map((item) =>
            item === group ? { ...group, topPercent } : item,
          ),
        );
    },
    [group, layout, saveGroups],
  );
  const handleCount = useCallback(
    (event: React.ChangeEvent<HTMLSelectElement>) => {
      const count = Number(event.target.value);
      saveSplit(
        count ? { ...(split ?? defaultSplit(uuid)), count } : undefined,
      );
    },
    [saveSplit, split, uuid],
  );
  const handleAfter = useCallback(
    (event: React.ChangeEvent<HTMLSelectElement>) => {
      if (split) saveSplit({ ...split, after: event.target.value });
    },
    [saveSplit, split],
  );
  const handleShowSource = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      if (split) saveSplit({ ...split, showSource: event.target.checked });
    },
    [saveSplit, split],
  );
  const handleSourceAtEnd = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      if (split) saveSplit({ ...split, sourceAtEnd: event.target.checked });
    },
    [saveSplit, split],
  );

  return (
    <div className='deck-column-settings'>
      <h3 className='deck-settings-heading'>
        <FormattedMessage
          id='deck.layout.title'
          defaultMessage='Column layout'
        />
      </h3>
      <label className='deck-column-settings__field'>
        <FormattedMessage
          id='deck.layout.combine'
          defaultMessage='Stack with column'
        />
        <select
          value={partner}
          disabled={!!split && (!split.showSource || split.sourceAtEnd)}
          onChange={handleCombine}
        >
          <option value=''>
            <FormattedMessage id='deck.layout.none' defaultMessage='None' />
          </option>
          {eligibleColumns.map((column) => (
            <option key={column.uuid} value={column.uuid}>
              {columnLabel(column)}
            </option>
          ))}
        </select>
      </label>
      {group && (
        <>
          <button className='text-btn' type='button' onClick={handleSwap}>
            <FormattedMessage
              id='deck.layout.swap'
              defaultMessage='Swap top and bottom'
            />
          </button>
          <label className='deck-column-settings__field'>
            <FormattedMessage
              id='deck.layout.height'
              defaultMessage='Top column height (%)'
            />
            <input
              type='number'
              min={10}
              max={90}
              step={5}
              value={group.topPercent}
              onChange={handleHeight}
            />
          </label>
        </>
      )}
      {canSplitColumn(columnType) && (
        <>
          <label className='deck-column-settings__field'>
            <FormattedMessage
              id='deck.layout.split_count'
              defaultMessage='Split views'
            />
            <select value={split?.count ?? 0} onChange={handleCount}>
              <option value={0}>
                <FormattedMessage id='deck.layout.none' defaultMessage='None' />
              </option>
              {[2, 3, 4, 5, 6, 7, 8].map((count) => (
                <option key={count} value={count}>
                  {count}
                </option>
              ))}
            </select>
          </label>
          {split && (
            <>
              <label className='deck-column-settings__field'>
                <FormattedMessage
                  id='deck.layout.split_after'
                  defaultMessage='Place split views after'
                />
                <select value={split.after} onChange={handleAfter}>
                  {columns.map((column) => (
                    <option key={column.uuid} value={column.uuid}>
                      {columnLabel(column)}
                    </option>
                  ))}
                </select>
              </label>
              <label className='deck-column-settings__check'>
                <input
                  type='checkbox'
                  checked={split.showSource}
                  disabled={!!group}
                  onChange={handleShowSource}
                />
                <FormattedMessage
                  id='deck.layout.show_source'
                  defaultMessage='Show original column'
                />
              </label>
              <label className='deck-column-settings__check'>
                <input
                  type='checkbox'
                  checked={split.sourceAtEnd}
                  disabled={!!group || !split.showSource}
                  onChange={handleSourceAtEnd}
                />
                <FormattedMessage
                  id='deck.layout.source_at_end'
                  defaultMessage='Place original column at the end'
                />
              </label>
            </>
          )}
        </>
      )}
    </div>
  );
};
