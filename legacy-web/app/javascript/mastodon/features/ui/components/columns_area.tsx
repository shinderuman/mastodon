import {
  Children,
  cloneElement,
  forwardRef,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from 'react';

import classNames from 'classnames';
import { useLocation } from 'react-router-dom';

import { useAppSelector } from '@/mastodon/store';
import { useAppHistory } from 'mastodon/components/router';
import { Footer } from 'mastodon/features/custom_homepage/components/footer';
import { Header } from 'mastodon/features/custom_homepage/components/header';
import { CollapsibleNavigationPanel } from 'mastodon/features/navigation_panel';
import { useIdentity } from 'mastodon/identity_context';
import {
  preventDeckControlFocusScroll,
  preserveDeckPositionOnClick,
} from 'mastodon/scroll';

import { useBreakpoint } from '../hooks/useBreakpoint';
import {
  Compose,
  Notifications,
  HomeTimeline,
  CommunityTimeline,
  PublicTimeline,
  HashtagTimeline,
  DirectTimeline,
  FavouritedStatuses,
  BookmarkedStatuses,
  ListTimeline,
  Directory,
  GettingStarted,
  PrivateBlueskyCandidates,
} from '../util/async-components';
import { useColumnsContext } from '../util/columns_context';
import {
  ColumnIndexContext,
  DeckBlurContext,
  DeckColumnContext,
  DeckReviewContext,
  DeckRouteContext,
  DeckVideoContext,
  selectDeckColumns,
  selectDeckLayout,
} from '../util/deck_context';
import type {
  DeckReviewSelection,
  DeckSplitTarget,
} from '../util/deck_context';
import {
  buildDeckLayout,
  DECK_ROUTE_COLUMN,
  deckGroupAnchor,
  isRouteGroup,
  splitSlotKey,
} from '../util/deck_layout';
import type {
  DeckColumnDefinition,
  DeckColumnSplit,
  DeckSlot,
} from '../util/deck_layout';
import type { DeckVideoMode } from '../util/deck_video_layout';
import {
  nextDeckVideoMode,
  videoSlotPosition,
  wideVideoLayout,
} from '../util/deck_video_layout';

import Bundle from './bundle';
import { BundleColumnError } from './bundle_column_error';
import { ColumnLoading } from './column_loading';
import { ComposePanel, RedirectToMobileComposeIfNeeded } from './compose_panel';
import { DeckVideoPlayer } from './deck_video_player';
import DrawerLoading from './drawer_loading';

const componentMap = {
  COMPOSE: Compose,
  HOME: HomeTimeline,
  NOTIFICATIONS: Notifications,
  PUBLIC: PublicTimeline,
  REMOTE: PublicTimeline,
  COMMUNITY: CommunityTimeline,
  HASHTAG: HashtagTimeline,
  DIRECT: DirectTimeline,
  FAVOURITES: FavouritedStatuses,
  BOOKMARKS: BookmarkedStatuses,
  LIST: ListTimeline,
  DIRECTORY: Directory,
} as const;

const TabsBarPortal = () => {
  const { setTabsBarElement } = useColumnsContext();

  const setRef = useCallback(
    (element: HTMLDivElement | null) => {
      if (element) {
        setTabsBarElement(element);
      }
    },
    [setTabsBarElement],
  );

  return <div id='tabs-bar__portal' ref={setRef} />;
};

type FetchedComponent = React.FC<{
  columnId?: string;
  multiColumn?: boolean;
  params: unknown;
}>;

const DeckColumn: React.FC<{
  column: DeckColumnDefinition;
  columnIndex: number;
  split?: DeckColumnSplit;
  targets: DeckSplitTarget[];
}> = ({ column, columnIndex, split, targets }) => {
  const [scrollPositions] = useState(() => new Map<string, boolean>());
  const [scrollPositionVersion, setScrollPositionVersion] = useState(0);
  const [unreadCounts, setUnreadCounts] = useState(
    () => new Map<string, number>(),
  );
  const setUnreadCount = useCallback(
    (scope: string, count: number | undefined) => {
      setUnreadCounts((current) => {
        if (current.get(scope) === count) return current;
        const next = new Map(current);
        if (count === undefined) next.delete(scope);
        else next.set(scope, count);
        return next;
      });
    },
    [],
  );
  const scrollPositionsChanged = useCallback(() => {
    setScrollPositionVersion((version) => version + 1);
  }, []);
  const context = useMemo(
    () => ({
      uuid: column.uuid,
      columnType: column.id,
      tag: column.id === 'HASHTAG' ? column.params?.id : undefined,
      showSource: split?.showSource !== false,
      count: split?.count ?? 0,
      targets,
      scrollPositions,
      scrollPositionsChanged,
      unreadCounts,
      setUnreadCount,
      scrollPositionVersion,
    }),
    [
      column.uuid,
      column.id,
      column.params?.id,
      split,
      targets,
      scrollPositions,
      scrollPositionsChanged,
      unreadCounts,
      setUnreadCount,
      scrollPositionVersion,
    ],
  );

  return (
    <ColumnIndexContext.Provider value={columnIndex}>
      <DeckColumnContext.Provider value={context}>
        <Bundle
          fetchComponent={componentMap[column.id as keyof typeof componentMap]}
          loading={renderLoading(column.id)}
          error={ErrorComponent}
        >
          {(SpecificComponent: FetchedComponent) => (
            <SpecificComponent
              columnId={column.uuid}
              params={column.params ?? null}
              multiColumn
              {...column.params?.other}
            />
          )}
        </Bundle>
      </DeckColumnContext.Provider>
    </ColumnIndexContext.Provider>
  );
};

const SplitSlot: React.FC<{
  slotKey: string;
  register: (key: string, element: HTMLElement | null) => void;
}> = ({ slotKey, register }) => {
  const setRef = useCallback(
    (element: HTMLDivElement | null) => {
      register(slotKey, element);
    },
    [register, slotKey],
  );

  return <div className='deck-split-slot' ref={setRef} />;
};

export const ColumnsArea = forwardRef<
  HTMLDivElement,
  {
    singleColumn?: boolean;
    minimalShell?: boolean;
    children: React.ReactElement | React.ReactElement[];
  }
>(({ children, minimalShell, singleColumn }, ref) => {
  const { pathname, search } = useLocation();
  const history = useAppHistory();
  const timelinePath = pathname.replace(/^\/deck(?=\/)/, '');
  const directReview = useMemo<DeckReviewSelection | null>(() => {
    if (singleColumn || minimalShell) return null;
    const tagReview = /^\/tag_discovery\/([^/]+)\/candidates$/.exec(
      timelinePath,
    );
    if (!tagReview && timelinePath !== '/bluesky/candidates') return null;
    const state = new URLSearchParams(search).get('state');
    return {
      columnUuid:
        tagReview?.[1] ??
        new URLSearchParams(search).get('column_uuid') ??
        undefined,
      provider: tagReview ? 'follow' : 'bluesky',
      initialSection:
        new URLSearchParams(search).get('section') === 'settings'
          ? 'settings'
          : undefined,
      candidateDid: tagReview
        ? undefined
        : (new URLSearchParams(search).get('did') ?? undefined),
      initialTab:
        state === 'followed' ||
        state === 'excluded' ||
        state === 'deferred' ||
        state === 'pending'
          ? state
          : undefined,
    };
  }, [minimalShell, search, singleColumn, timelinePath]);
  const [review, setReview] = useState<
    (DeckReviewSelection & { version: number }) | null
  >(() => directReview && { ...directReview, version: 0 });
  const openReview = useCallback((selection: DeckReviewSelection) => {
    setReview((previous) => ({
      ...selection,
      version: (previous?.version ?? 0) + 1,
    }));
  }, []);
  useEffect(() => {
    if (directReview) openReview(directReview);
  }, [directReview, openReview]);
  const closeReview = useCallback(() => {
    setReview(null);
    if (directReview) history.replace('/deck/getting-started');
  }, [directReview, history]);
  const routeContext = useMemo(() => {
    if (
      !/^\/(?:home|timelines\/home|public(?:\/local|\/remote)?|tags\/[^/]+|(?:timelines\/)?lists\/\d+|favourites|bookmarks|notifications|conversations|timelines\/direct|links\/[^/]+|@[^/]+(?:\/with_replies|\/tagged(?:\/[^/]+)?)?|accounts\/\d+(?:\/with_replies)?)$/.test(
        timelinePath,
      )
    )
      return null;
    return {
      uuid: `route:${timelinePath}`,
      columnType:
        timelinePath === '/notifications'
          ? 'NOTIFICATIONS'
          : ['/conversations', '/timelines/direct'].includes(timelinePath)
            ? 'DIRECT'
            : 'ROUTE',
      showSource: true,
      count: 0,
      targets: [],
      scrollPositions: new Map<string, boolean>(),
    };
  }, [timelinePath]);
  const renderComposePanel = !useBreakpoint('full');
  const columns = useAppSelector(selectDeckColumns);
  const layout = useAppSelector(selectDeckLayout);
  const { accountId } = useIdentity();
  const [videoMode, setVideoMode] = useState<DeckVideoMode>('hidden');
  const videoOpen = videoMode !== 'hidden';
  const [videoMounted, setVideoMounted] = useState(false);
  const toggleVideo = useCallback(() => {
    setVideoMounted(true);
    setVideoMode(nextDeckVideoMode);
  }, []);
  const closeVideo = useCallback(() => {
    setVideoMode('hidden');
  }, []);
  const videoContext = useMemo(
    () => (accountId ? { mode: videoMode, toggle: toggleVideo } : null),
    [accountId, videoMode, toggleVideo],
  );
  const slots = useMemo(() => {
    const wide = videoMode === 'wide';
    const baseSlots = buildDeckLayout(columns, layout);
    const currentSlots = wide
      ? wideVideoLayout(
          baseSlots,
          columns,
          /^\/(?:timelines\/)?home$/.test(timelinePath),
        )
      : baseSlots;
    const result: (DeckSlot | { kind: 'review' } | { kind: 'video' })[] = [];
    const videoPosition = videoSlotPosition(currentSlots, columns, wide);
    if (accountId && videoPosition === 0) result.push({ kind: 'video' });
    for (const [index, slot] of currentSlots.entries()) {
      result.push(slot);
      if (accountId && index + 1 === videoPosition)
        result.push({ kind: 'video' });
      if (
        review &&
        (slot.kind === 'route' ||
          (slot.kind === 'group' && isRouteGroup(slot.group)))
      )
        result.push({ kind: 'review' });
    }
    return result;
  }, [accountId, columns, layout, review, timelinePath, videoMode]);
  const [splitElements, setSplitElements] = useState(
    () => new Map<string, HTMLElement>(),
  );
  const [blurred, setBlurred] = useState(false);
  const toggleBlur = useCallback(() => {
    setBlurred((value) => !value);
  }, []);
  const blurContext = useMemo(
    () =>
      Object.keys(layout.splits).length
        ? { blurred, toggle: toggleBlur }
        : null,
    [blurred, layout.splits, toggleBlur],
  );
  const registerSplit = useCallback(
    (key: string, element: HTMLElement | null) => {
      setSplitElements((current) => {
        if (element === current.get(key) || (!element && !current.has(key)))
          return current;
        const next = new Map(current);
        if (element) next.set(key, element);
        else next.delete(key);
        return next;
      });
    },
    [],
  );
  const isModalOpen = useAppSelector(
    (state) => !state.modal.get('stack').isEmpty(),
  );

  if (minimalShell) {
    return (
      <div className='columns-area__panels'>
        <div className='columns-area__panels__main'>
          <Header />

          <div className='tabs-bar__wrapper'>
            <TabsBarPortal />
          </div>

          <div className='columns-area columns-area--mobile'>{children}</div>

          <Footer />
        </div>
      </div>
    );
  }

  if (singleColumn) {
    return (
      <div className='columns-area__panels'>
        <div className='columns-area__panels__pane columns-area__panels__pane--compositional'>
          <div className='columns-area__panels__pane__inner'>
            {renderComposePanel && <ComposePanel />}
            <RedirectToMobileComposeIfNeeded />
          </div>
        </div>

        <main className='columns-area__panels__main'>
          <div className='tabs-bar__wrapper'>
            <TabsBarPortal />
          </div>

          <DeckColumnContext.Provider value={routeContext}>
            <div className='columns-area columns-area--mobile'>{children}</div>
          </DeckColumnContext.Provider>
        </main>

        <CollapsibleNavigationPanel />
      </div>
    );
  }

  const columnIndices = new Map<string, number>();
  let nextIndex = 1;
  const indexColumn = (uuid: string) => {
    const compose =
      columns.find((column) => column.uuid === uuid)?.id === 'COMPOSE';
    columnIndices.set(uuid, compose ? 0 : nextIndex++);
  };

  for (const slot of slots) {
    if (slot.kind === 'group') {
      indexColumn(slot.group.top);
      indexColumn(slot.group.bottom);
    } else if (slot.kind === 'column' && !slot.hidden) {
      indexColumn(slot.uuid);
    } else if (slot.kind === 'split') {
      columnIndices.set(splitSlotKey(slot.uuid, slot.index), nextIndex++);
    } else if (slot.kind === 'route') {
      columnIndices.set('route', nextIndex++);
    } else if (slot.kind === 'review') {
      columnIndices.set('review', nextIndex++);
    } else if (slot.kind === 'video' && videoOpen) {
      columnIndices.set('video', nextIndex++);
    }
  }

  const renderRoute = () => (
    <ColumnIndexContext.Provider
      key='route'
      value={columnIndices.get(DECK_ROUTE_COLUMN) ?? 1}
    >
      <DeckRouteContext.Provider value>
        <DeckColumnContext.Provider value={routeContext}>
          {directReview ? (
            <Bundle
              fetchComponent={GettingStarted}
              loading={renderLoading('ROUTE')}
              error={ErrorComponent}
            >
              {(Component: FetchedComponent) => (
                <Component multiColumn params={null} />
              )}
            </Bundle>
          ) : (
            Children.map(children, (child) =>
              cloneElement(child, { multiColumn: true }),
            )
          )}
        </DeckColumnContext.Provider>
      </DeckRouteContext.Provider>
    </ColumnIndexContext.Provider>
  );

  const renderColumn = (uuid: string) => {
    if (uuid === DECK_ROUTE_COLUMN) return renderRoute();
    const column = columns.find((item) => item.uuid === uuid);
    if (!column) return null;

    const split = layout.splits[uuid];
    const targets: DeckSplitTarget[] = [];
    for (let index = 0; index < (split?.count ?? 0); index++) {
      const key = splitSlotKey(uuid, index);
      const element = splitElements.get(key);
      const columnIndex = columnIndices.get(key);
      if (element && columnIndex !== undefined)
        targets.push({ index, columnIndex, element });
    }

    return (
      <DeckColumn
        key={uuid}
        column={column}
        columnIndex={columnIndices.get(uuid) ?? 0}
        split={split}
        targets={targets}
      />
    );
  };

  return (
    <DeckBlurContext.Provider value={blurContext}>
      <DeckReviewContext.Provider value={openReview}>
        <DeckVideoContext.Provider value={videoContext}>
          <main
            className={classNames('columns-area', {
              unscrollable: isModalOpen,
            })}
            ref={ref}
            tabIndex={isModalOpen ? undefined : 0}
            onMouseDownCapture={preventDeckControlFocusScroll}
            onClickCapture={preserveDeckPositionOnClick}
          >
            {slots.map((slot) => {
              switch (slot.kind) {
                case 'column':
                  return renderColumn(slot.uuid);
                case 'group': {
                  const { top, bottom, topPercent } = slot.group;
                  const compose = columns.find(
                    (column) =>
                      column.id === 'COMPOSE' &&
                      [top, bottom].includes(column.uuid),
                  );
                  return (
                    <div
                      key={`group:${compose?.uuid ?? deckGroupAnchor(slot.group)}`}
                      className={classNames('deck-column-group', {
                        'deck-column-group--compose': !!compose,
                      })}
                      style={{
                        gridTemplateRows: `minmax(0, ${topPercent}fr) minmax(0, ${100 - topPercent}fr)`,
                      }}
                    >
                      {renderColumn(top)}
                      {renderColumn(bottom)}
                    </div>
                  );
                }
                case 'split': {
                  const key = splitSlotKey(slot.uuid, slot.index);
                  return (
                    <SplitSlot
                      key={key}
                      slotKey={key}
                      register={registerSplit}
                    />
                  );
                }
                case 'route':
                  return renderRoute();
                case 'video':
                  return videoMounted && accountId ? (
                    <ColumnIndexContext.Provider
                      key='video'
                      value={columnIndices.get('video') ?? 1}
                    >
                      <DeckVideoPlayer
                        key={accountId}
                        accountId={accountId}
                        open={videoOpen}
                        wide={videoMode === 'wide'}
                        close={closeVideo}
                      />
                    </ColumnIndexContext.Provider>
                  ) : null;
                case 'review':
                  return (
                    review && (
                      <ColumnIndexContext.Provider
                        key={`review:${review.version}`}
                        value={columnIndices.get('review') ?? 1}
                      >
                        <Bundle
                          fetchComponent={PrivateBlueskyCandidates}
                          loading={renderLoading('REVIEW')}
                          error={ErrorComponent}
                        >
                          {(
                            Component: React.FC<{
                              multiColumn: boolean;
                              params: { columnUuid?: string };
                              initialTab?: DeckReviewSelection['initialTab'];
                              initialSection?: DeckReviewSelection['initialSection'];
                              initialProvider?: DeckReviewSelection['provider'];
                              initialCandidateDid?: string;
                              initialFollowCandidate?: DeckReviewSelection['followCandidate'];
                              onClose: () => void;
                            }>,
                          ) => (
                            <Component
                              multiColumn
                              params={{ columnUuid: review.columnUuid }}
                              initialTab={review.initialTab}
                              initialSection={review.initialSection}
                              initialProvider={review.provider}
                              initialCandidateDid={review.candidateDid}
                              initialFollowCandidate={review.followCandidate}
                              onClose={closeReview}
                            />
                          )}
                        </Bundle>
                      </ColumnIndexContext.Provider>
                    )
                  );
              }
            })}
          </main>
        </DeckVideoContext.Provider>
      </DeckReviewContext.Provider>
    </DeckBlurContext.Provider>
  );
});

ColumnsArea.displayName = 'ColumnsArea';

const ErrorComponent = (props: { onRetry: () => void }) => {
  return <BundleColumnError multiColumn errorType='network' {...props} />;
};

const renderLoading = (columnId: string) => {
  const LoadingComponent =
    columnId === 'COMPOSE' ? <DrawerLoading /> : <ColumnLoading multiColumn />;
  return () => LoadingComponent;
};
