import { createContext, useContext, useMemo } from 'react';

import { createSelector } from '@reduxjs/toolkit';
import type { Collection } from 'immutable';

import type { RootState } from 'mastodon/store';
import { useAppSelector } from 'mastodon/store';

import type { DeckColumnDefinition, DeckLayout } from './deck_layout';
import { normalizeDeckLayout } from './deck_layout';
import type { DeckRuleScope } from './deck_rules';
import { normalizeDeckRules } from './deck_rules';
import type { DeckVideoMode } from './deck_video_layout';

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
  tag?: string;
  showSource: boolean;
  count: number;
  targets: DeckSplitTarget[];
  scrollPositions: Map<string, boolean>;
  scrollPositionsChanged?: () => void;
  unreadCounts?: Map<string, number>;
  setUnreadCount?: (scope: string, count: number | undefined) => void;
}

export const DeckColumnContext = createContext<DeckColumnContextValue | null>(
  null,
);
export const DeckSplitViewContext = createContext<number | null>(null);
export const ColumnIndexContext = createContext(1);
export const DeckRouteContext = createContext(false);

export type DeckReviewTab = 'pending' | 'deferred' | 'followed' | 'excluded';
export type DeckReviewProvider = 'follow' | 'bluesky';
export interface DeckReviewSelection {
  columnUuid?: string;
  provider?: DeckReviewProvider;
  initialTab?: DeckReviewTab;
  initialSection?: 'settings';
  candidateDid?: string;
  followCandidate?: { id: string; state: DeckReviewTab };
}

export const DeckReviewContext = createContext<
  ((selection: DeckReviewSelection) => void) | null
>(null);

export const useDeckColumn = () => useContext(DeckColumnContext);
export const useDeckSplitView = () => useContext(DeckSplitViewContext);
export const useColumnIndexContext = () => useContext(ColumnIndexContext);

export const DeckBlurContext = createContext<{
  blurred: boolean;
  toggle: () => void;
} | null>(null);
export const useDeckBlur = () => useContext(DeckBlurContext);

export const useDeckRules = (
  uuid: string | undefined,
  scope: DeckRuleScope,
) => {
  const rules = useAppSelector((state) => {
    if (!uuid) return undefined;
    const settings = state.settings as Collection<string, unknown>;
    const specific = settings.getIn(['deckRules', uuid, scope]) as
      | Collection<number, unknown>
      | undefined;
    if (specific || !scope.startsWith('split:')) return specific;
    return settings.getIn(['deckRules', uuid, 'split']) as
      | Collection<number, unknown>
      | undefined;
  });
  return useMemo(() => normalizeDeckRules(rules?.toJS()), [rules]);
};

export const DeckVideoContext = createContext<{
  mode: DeckVideoMode;
  toggle: () => void;
} | null>(null);
