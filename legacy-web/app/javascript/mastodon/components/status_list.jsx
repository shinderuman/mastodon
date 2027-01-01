import PropTypes from 'prop-types';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react';

import ImmutablePropTypes from 'react-immutable-proptypes';
import ImmutablePureComponent from 'react-immutable-pure-component';

import { debounce } from 'lodash';

import { scrollTopTimeline, TIMELINE_GAP, TIMELINE_PINNED_VIEW_ALL, TIMELINE_SUGGESTIONS } from 'mastodon/actions/timelines';
import { isNonStatusId } from 'mastodon/actions/timelines_typed';
import { RegenerationIndicator } from 'mastodon/components/regeneration_indicator';
import { PrivateBlueskyStatus } from 'mastodon/components/private_bluesky_status';
import { InlineFollowSuggestions } from 'mastodon/features/home_timeline/components/inline_follow_suggestions';
import { PinnedShowAllButton } from '@/mastodon/features/account_timeline/components/pinned_statuses';
import { useDeckColumn, useDeckSplitView, useDeckRules } from 'mastodon/features/ui/util/deck_context';
import { deckScrollScope, useDeckFollowNewPosts } from 'mastodon/features/ui/util/deck_scroll';
import { partitionTimelineEntries } from 'mastodon/features/ui/util/deck_layout';
import { evaluateDeckRules } from 'mastodon/features/ui/util/deck_rules';
import { readStableSplitAssignments, reconcileTimelineShuffle, shuffledTimelineEntries } from 'mastodon/features/ui/util/timeline_shuffle';
import { useTimelineShuffle } from 'mastodon/features/ui/util/timeline_shuffle_context';
import { privateBlueskyPostId } from 'mastodon/features/ui/util/private_bluesky';
import { useAppDispatch, useAppSelector } from 'mastodon/store';
import { me } from 'mastodon/initial_state';

import { StatusQuoteManager } from '../components/status_quoted';

import { LoadGap } from './load_gap';
import ScrollableList from './scrollable_list';


const classifyTimelineItem = id => id === TIMELINE_GAP ? 'gap' : isNonStatusId(id) ? 'other' : 'post';

class StatusList extends ImmutablePureComponent {

  static propTypes = {
    scrollKey: PropTypes.string.isRequired,
    statusIds: ImmutablePropTypes.list.isRequired,
    featuredStatusIds: ImmutablePropTypes.list,
    onLoadMore: PropTypes.func,
    onScrollToTop: PropTypes.func,
    onScroll: PropTypes.func,
    trackScroll: PropTypes.bool,
    isLoading: PropTypes.bool,
    isPartial: PropTypes.bool,
    hasMore: PropTypes.bool,
    prepend: PropTypes.node,
    append: PropTypes.node,
    footer: PropTypes.node,
    numPending: PropTypes.number,
    unreadStatusIds: ImmutablePropTypes.set,
    pendingStatusIds: ImmutablePropTypes.list,
    onLoadPending: PropTypes.func,
    emptyMessage: PropTypes.node,
    alwaysPrepend: PropTypes.bool,
    withCounters: PropTypes.bool,
    timelineId: PropTypes.string,
    lastId: PropTypes.string,
    bindToDocument: PropTypes.bool,
    statusProps: PropTypes.object,
    className: PropTypes.string,
    splitIndex: PropTypes.number,
    splitCount: PropTypes.number,
    presentations: PropTypes.instanceOf(Map),
    shuffledEntries: PropTypes.array,
  };

  static defaultProps = {
    trackScroll: true,
  };

  handleLoadOlder = debounce(() => {
    const { statusIds, lastId, onLoadMore } = this.props;
    onLoadMore(lastId || (statusIds.size > 0 ? statusIds.last() : undefined));
  }, 300, { leading: true });

  setRef = c => {
    this.node = c;
  };

  componentWillUnmount () {
    this.handleLoadOlder.cancel();
  }

  render () {
    const { statusIds, featuredStatusIds, onLoadMore, timelineId, statusProps, splitIndex, splitCount, presentations, shuffledEntries, unreadStatusIds: _unreadStatusIds, pendingStatusIds: _pendingStatusIds, ...other }  = this.props;
    const { isLoading, isPartial } = other;

    if (isPartial) {
      return <RegenerationIndicator />;
    }

    const entries = (shuffledEntries ?? (splitIndex == null ? statusIds.toArray().map((id, index) => ({ id, index })) : partitionTimelineEntries(
      statusIds.toArray(), splitCount, splitIndex,
      classifyTimelineItem,
    ))).filter(({ id }) => !presentations?.get(id)?.hidePost);

    let scrollableContent = (isLoading || entries.length > 0) ? (
      entries.map(({ id: statusId, index }) => {
        switch(statusId) {
        case TIMELINE_SUGGESTIONS:
          return (
            <InlineFollowSuggestions key={TIMELINE_SUGGESTIONS} />
          );
        case TIMELINE_GAP:
          return (
            <LoadGap
              key={'gap:' + statusIds.get(index + 1)}
              disabled={isLoading}
              param={index > 0 ? statusIds.get(index - 1) : null}
              onClick={onLoadMore}
            />
          );
        default:
          if (privateBlueskyPostId(statusId)) {
            return <PrivateBlueskyStatus key={statusId} id={statusId} deckPresentation={presentations?.get(statusId)} />;
          }
          return (
            <StatusQuoteManager
              key={statusId}
              id={statusId}
              contextType={timelineId}
              scrollKey={this.props.scrollKey}
              showThread
              withCounters={this.props.withCounters}
              deckPresentation={presentations?.get(statusId)}
              {...statusProps}
            />
          );
        }
      })
    ) : null;

    if (scrollableContent && featuredStatusIds && (splitIndex == null || splitIndex === 0)) {
      scrollableContent = featuredStatusIds.filter(statusId => !presentations?.get(statusId)?.hidePost).map(statusId => {
        if (statusId === TIMELINE_PINNED_VIEW_ALL) {
          return <PinnedShowAllButton key={TIMELINE_PINNED_VIEW_ALL} />
        }
        return (
          <StatusQuoteManager
            key={`f-${statusId}`}
            id={statusId}
            featured
            contextType={timelineId}
            showThread
            withCounters={this.props.withCounters}
            deckPresentation={presentations?.get(statusId)}
            {...statusProps} />
        );
      }).concat(scrollableContent);
    }

    return (
      <ScrollableList {...other} showLoading={isLoading && statusIds.size === 0} onLoadMore={onLoadMore && this.handleLoadOlder} ref={this.setRef}>
        {scrollableContent}
      </ScrollableList>
    );
  }
}

// All split views share the same timeline data and pending queue. Only mark
// the timeline as scrolled to the top when every displayed view is at the top.
export default function DeckStatusList(props) {
  const deck = useDeckColumn();
  const splitIndex = useDeckSplitView();
  const dispatch = useAppDispatch();
  const positions = deck?.count && props.onScrollToTop ? deck.scrollPositions : null;
  const followNewPosts = useDeckFollowNewPosts();
  const followRef = useRef(followNewPosts);
  followRef.current = followNewPosts;
  const scope = deckScrollScope(splitIndex);
  const notifyPositions = deck?.scrollPositionsChanged;
  const reportUnread = deck?.setUnreadCount;
  const listRef = useRef(null);
  const scrollKey = splitIndex == null ? props.scrollKey : `${props.scrollKey}:split:${splitIndex}`;
  const timelineId = props.timelineId;
  const shuffle = useTimelineShuffle();
  const registerShuffleView = shuffle?.register;
  const updateShuffle = shuffle?.update;
  const shuffleCount = splitIndex == null ? 1 : (deck?.count ?? 1);
  const stableSplitKey = splitIndex == null ? undefined : `${me}:${deck?.uuid}:${timelineId ?? ''}:${shuffleCount}`;
  const restoredAssignments = useMemo(() => stableSplitKey ? readStableSplitAssignments(stableSplitKey) : undefined, [stableSplitKey]);
  const shuffleInput = useMemo(() => ({
    key: `${timelineId ?? ''}:${props.scrollKey}`,
    count: shuffleCount,
    items: props.statusIds.toArray(),
    classify: classifyTimelineItem,
    stableSplitKey,
    restoredAssignments,
  }), [props.scrollKey, props.statusIds, restoredAssignments, shuffleCount, stableSplitKey, timelineId]);
  useLayoutEffect(() => registerShuffleView?.(), [registerShuffleView]);
  useLayoutEffect(() => { updateShuffle?.(shuffleInput); }, [shuffleInput, updateShuffle]);
  const shuffleState = shuffle?.timeline;
  const reconciledShuffle = useMemo(() => {
    if (!shuffleState?.lanes && !stableSplitKey) return undefined;
    return reconcileTimelineShuffle(shuffleState ?? null, shuffleInput);
  }, [shuffleInput, shuffleState, stableSplitKey]);
  const shuffledEntries = useMemo(() => reconciledShuffle && shuffledTimelineEntries(reconciledShuffle, splitIndex ?? 0), [reconciledShuffle, splitIndex]);
  const rules = useDeckRules(deck?.uuid, splitIndex == null ? 'source' : `split:${splitIndex}`);
  const statuses = useAppSelector(state => rules.length ? state.statuses : null);
  const accounts = useAppSelector(state => rules.length ? state.accounts : null);
  const evaluate = useMemo(() => {
    const cache = new WeakMap();
    return (status, acct) => {
      const cached = cache.get(status);
      if (cached?.acct === acct) return cached.presentation;
      const media = status.get('media_attachments');
      const presentation = evaluateDeckRules(rules, {
        account: acct,
        contentHtml: status.getIn(['translation', 'contentHtml']) || status.get('contentHtml') || '',
        hasGallery: !!media?.size && (media.size > 1 || ['image', 'gifv', 'unknown'].includes(media.getIn([0, 'type']))),
      });
      cache.set(status, { acct, presentation });
      return presentation;
    };
  }, [rules]);

  const presentations = useMemo(() => {
    if (!statuses || !accounts) return undefined;
    const result = new Map();
    props.statusIds.concat(props.featuredStatusIds ?? [], props.pendingStatusIds ?? []).forEach(id => {
      if (isNonStatusId(id)) return;
      const base = statuses.get(id);
      const status = statuses.get(base?.get('reblog')) || base;
      if (!status?.get('account')) return;
      const acct = accounts.get(status.get('account'))?.get('acct') || '';
      result.set(id, evaluate(status, acct));
    });
    return result;
  }, [accounts, evaluate, props.featuredStatusIds, props.pendingStatusIds, props.statusIds, statuses]);

  // Count only arrivals assigned to this view, after applying its display rules.
  const visibleUnread = useMemo(() => {
    if (!props.unreadStatusIds?.size) return [];
    const entries = shuffledEntries ?? props.statusIds.toArray().map(id => ({ id }));
    return entries.filter(({ id }) => props.unreadStatusIds.has(id) && !presentations?.get(id)?.hidePost).map(({ id }) => id);
  }, [presentations, props.statusIds, props.unreadStatusIds, shuffledEntries]);
  const pendingCount = useMemo(() => {
    if (!props.pendingStatusIds) return props.numPending ?? 0;
    if (splitIndex == null) return props.pendingStatusIds.count(id => !presentations?.get(id)?.hidePost);
    if (!props.pendingStatusIds.size) return 0;

    // Project the pending queue onto the same stable assignments used when
    // those posts become visible. The actual entries remain in the shared queue.
    const projection = reconcileTimelineShuffle(reconciledShuffle ?? null, {
      ...shuffleInput,
      items: props.pendingStatusIds.concat(props.statusIds).toArray(),
    });
    const entries = shuffledTimelineEntries(projection, splitIndex) ?? [];
    return entries.filter(({ id }) => props.pendingStatusIds.includes(id) && !presentations?.get(id)?.hidePost).length;
  }, [presentations, props.numPending, props.pendingStatusIds, props.statusIds, reconciledShuffle, shuffleInput, splitIndex]);
  const acknowledged = useMemo(() => new Set(), [scope, timelineId]);
  const unreadView = useRef({ visibleUnread, pendingCount });
  unreadView.current = { visibleUnread, pendingCount };

  const publishUnread = useCallback((atTop) => {
    if (!reportUnread) return;
    const { visibleUnread, pendingCount } = unreadView.current;
    if (atTop) visibleUnread.forEach(id => acknowledged.add(id));
    reportUnread(scope, pendingCount + visibleUnread.filter(id => !acknowledged.has(id)).length);
  }, [acknowledged, reportUnread, scope]);

  useLayoutEffect(() => {
    if (!reportUnread || !props.unreadStatusIds) return;
    // The child has already restored its scroll anchor, so this reflects the
    // lane's own position even while another lane is scrolled away.
    for (const id of acknowledged) {
      if (!props.unreadStatusIds.has(id)) acknowledged.delete(id);
    }
    const scrollable = listRef.current?.node;
    const atTop = scrollable?.node
      ? !scrollable.restorePosition && (followNewPosts ? scrollable.getScrollTop() < 100 : scrollable.getScrollTop() <= 1)
      : positions?.get(scope) === true;
    if (scrollable?.node && positions?.has(scope) && positions.get(scope) !== atTop) {
      positions.set(scope, atTop);
      notifyPositions?.();
    }
    publishUnread(atTop);
  }, [acknowledged, followNewPosts, notifyPositions, pendingCount, positions, props.unreadStatusIds, publishUnread, reportUnread, scope, visibleUnread]);

  useEffect(() => () => reportUnread?.(scope, undefined), [reportUnread, scope]);

  const setTop = useCallback((top) => {
    if (top) publishUnread(true);
    if (!positions) return;
    if (positions.get(scope) !== top) {
      positions.set(scope, top);
      notifyPositions?.();
    }
    dispatch(scrollTopTimeline(timelineId, [...positions.values()].every(Boolean), !followRef.current));
  }, [dispatch, notifyPositions, positions, publishUnread, scope, timelineId]);

  useEffect(() => {
    if (!positions) return;
    if (!positions.has(scope)) setTop(true);
    return () => {
      positions.delete(scope);
      if (positions.size) dispatch(scrollTopTimeline(timelineId, [...positions.values()].every(Boolean), !followRef.current));
    };
  }, [dispatch, positions, scope, setTop, timelineId]);

  const onScrollToTop = useCallback((retainItems) => {
    setTop(true);
    if (!positions) props.onScrollToTop?.(retainItems);
  }, [positions, props.onScrollToTop, setTop]);
  const onScroll = useCallback((retainItems) => {
    setTop(false);
    if (!positions) props.onScroll?.(retainItems);
  }, [positions, props.onScroll, setTop]);

  return <StatusList
    {...props}
    ref={listRef}
    numPending={props.pendingStatusIds ? pendingCount : props.numPending}
    scrollKey={scrollKey}
    splitIndex={splitIndex}
    splitCount={deck?.count}
    presentations={presentations}
    shuffledEntries={shuffledEntries}
    onScrollToTop={positions || props.onScrollToTop ? onScrollToTop : undefined}
    onScroll={positions || props.onScroll ? onScroll : undefined}
  />;
}

DeckStatusList.propTypes = StatusList.propTypes;
