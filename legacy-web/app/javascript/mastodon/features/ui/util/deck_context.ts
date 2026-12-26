import { createContext, useContext } from 'react';

import { createSelector } from '@reduxjs/toolkit';
import type { Collection } from 'immutable';

import type { RootState } from 'mastodon/store';

import type { DeckColumnDefinition, DeckLayout } from './deck_layout';
import { normalizeDeckLayout } from './deck_layout';

export const selectDeckColumns = createSelector(
  [
    (state: RootState) =>
      (state.settings as Collection<string, unknown>).get('columns') as
        | Collection<number, unknown>
        | undefined,
  ],
  (columns) => (columns?.toJS() ?? []) as DeckColumnDefinition[],
);

export const selectDeckLayout = createSelector(
  [
    selectDeckColumns,
    (state: RootState) =>
      (state.settings as Collection<string, unknown>).get('deckLayout') as
        | Collection<string, unknown>
        | undefined,
  ],
  (columns, layout) =>
    normalizeDeckLayout(columns, layout?.toJS() as DeckLayout | undefined),
);

export interface DeckSplitTarget {
  index: number;
  columnIndex: number;
  element: HTMLElement;
}

export interface DeckColumnContextValue {
  uuid: string;
  columnType: string;
  showSource: boolean;
  count: number;
  targets: DeckSplitTarget[];
  scrollPositions: Map<string, boolean>;
}

export const DeckColumnContext = createContext<DeckColumnContextValue | null>(
  null,
);
export const DeckSplitViewContext = createContext<number | null>(null);
export const ColumnIndexContext = createContext(1);

export const useDeckColumn = () => useContext(DeckColumnContext);
export const useDeckSplitView = () => useContext(DeckSplitViewContext);
export const useColumnIndexContext = () => useContext(ColumnIndexContext);
