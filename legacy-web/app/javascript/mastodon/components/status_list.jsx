import PropTypes from 'prop-types';
import { useCallback, useEffect } from 'react';

import ImmutablePropTypes from 'react-immutable-proptypes';
import ImmutablePureComponent from 'react-immutable-pure-component';

import { debounce } from 'lodash';

import { scrollTopTimeline, TIMELINE_GAP, TIMELINE_PINNED_VIEW_ALL, TIMELINE_SUGGESTIONS } from 'mastodon/actions/timelines';
import { isNonStatusId } from 'mastodon/actions/timelines_typed';
import { RegenerationIndicator } from 'mastodon/components/regeneration_indicator';
import { InlineFollowSuggestions } from 'mastodon/features/home_timeline/components/inline_follow_suggestions';
import { PinnedShowAllButton } from '@/mastodon/features/account_timeline/components/pinned_statuses';
import { useDeckColumn, useDeckSplitView } from 'mastodon/features/ui/util/deck_context';
import { partitionTimelineEntries } from 'mastodon/features/ui/util/deck_layout';
import { useAppDispatch } from 'mastodon/store';

import { StatusQuoteManager } from '../components/status_quoted';

import { LoadGap } from './load_gap';
import ScrollableList from './scrollable_list';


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
    const { statusIds, featuredStatusIds, onLoadMore, timelineId, statusProps, splitIndex, splitCount, ...other }  = this.props;
    const { isLoading, isPartial } = other;

    if (isPartial) {
      return <RegenerationIndicator />;
    }

    const entries = splitIndex == null ? statusIds.toArray().map((id, index) => ({ id, index })) : partitionTimelineEntries(
      statusIds.toArray(), splitCount, splitIndex,
      id => id === TIMELINE_GAP ? 'gap' : isNonStatusId(id) ? 'other' : 'post',
    );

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
          return (
            <StatusQuoteManager
              key={statusId}
              id={statusId}
              contextType={timelineId}
              scrollKey={this.props.scrollKey}
              showThread
              withCounters={this.props.withCounters}
              {...statusProps}
            />
          );
        }
      })
    ) : null;

    if (scrollableContent && featuredStatusIds && (splitIndex == null || splitIndex === 0)) {
      scrollableContent = featuredStatusIds.map(statusId => {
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
  const scrollKey = splitIndex == null ? props.scrollKey : `${props.scrollKey}:split:${splitIndex}`;
  const timelineId = props.timelineId;

  const setTop = useCallback((top) => {
    if (!positions) return;
    positions.set(scrollKey, top);
    dispatch(scrollTopTimeline(timelineId, [...positions.values()].every(Boolean)));
  }, [dispatch, positions, scrollKey, timelineId]);

  useEffect(() => {
    if (!positions) return;
    if (!positions.has(scrollKey)) setTop(true);
    return () => {
      positions.delete(scrollKey);
      if (positions.size) dispatch(scrollTopTimeline(timelineId, [...positions.values()].every(Boolean)));
    };
  }, [dispatch, positions, scrollKey, setTop, timelineId]);

  const onScrollToTop = useCallback(() => setTop(true), [setTop]);
  const onScroll = useCallback(() => setTop(false), [setTop]);

  return <StatusList
    {...props}
    scrollKey={scrollKey}
    splitIndex={splitIndex}
    splitCount={deck?.count}
    onScrollToTop={positions ? onScrollToTop : props.onScrollToTop}
    onScroll={positions ? onScroll : props.onScroll}
  />;
}

DeckStatusList.propTypes = StatusList.propTypes;
