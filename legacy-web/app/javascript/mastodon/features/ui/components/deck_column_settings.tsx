import { useCallback } from 'react';

import { FormattedMessage } from 'react-intl';

import { fromJS } from 'immutable';

import { changeSetting } from 'mastodon/actions/settings';
import { expandedHashtagTimeline } from 'mastodon/hashtag_timeline';
import {
  privateBlueskyFeed,
  privateBlueskySources,
} from 'mastodon/initial_state';
import { useAppDispatch, useAppSelector } from 'mastodon/store';

import { useDeckColumnLabel } from '../util/deck_column_labels';
import { selectDeckColumns, selectDeckLayout } from '../util/deck_context';
import {
  canSplitColumn,
  deckGroupAnchor,
  defaultSplit,
  normalizeDeckLayout,
} from '../util/deck_layout';
import type { DeckLayout, DeckColumnSplit } from '../util/deck_layout';
import { selectedPrivateBlueskySources } from '../util/private_bluesky';

export const DeckColumnSettings: React.FC<{
  uuid: string;
  columnType: string;
}> = ({ uuid, columnType }) => {
  const columns = useAppSelector(selectDeckColumns);
  const layout = useAppSelector(selectDeckLayout);
  const columnLabel = useDeckColumnLabel();
  const dispatch = useAppDispatch();
  const selectedSources = useAppSelector(selectedPrivateBlueskySources);
  const showBlueskySettings =
    privateBlueskyFeed &&
    columnType === 'HASHTAG' &&
    columns
      .find((column) => column.uuid === uuid)
      ?.params?.id?.toLowerCase() === expandedHashtagTimeline.tag.toLowerCase();
  const handleBlueskySource = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      const { value, checked } = event.target;
      dispatch(
        changeSetting(
          ['privateBlueskySources'],
          checked
            ? selectedSources.push(value)
            : selectedSources.filterNot((did) => did === value),
        ),
      );
    },
    [dispatch, selectedSources],
  );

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

  const save = useCallback(
    (next: DeckLayout) => {
      dispatch(
        changeSetting(
          ['deckLayout'],
          fromJS(normalizeDeckLayout(columns, next)),
        ),
      );
    },
    [columns, dispatch],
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
      {showBlueskySettings && (
        <>
          <h3 className='deck-settings-heading'>
            <FormattedMessage
              id='deck.private_bluesky.sources'
              defaultMessage='Private Bluesky sources'
            />
          </h3>
          {privateBlueskySources.map((source) => (
            <label key={source.did} className='deck-column-settings__check'>
              <input
                type='checkbox'
                value={source.did}
                checked={selectedSources.includes(source.did)}
                onChange={handleBlueskySource}
              />
              {source.handle}
            </label>
          ))}
        </>
      )}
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
