import PropTypes from 'prop-types';
import { PureComponent } from 'react';

import { FormattedMessage } from 'react-intl';

import { Helmet } from '@unhead/react/helmet';

import { connect } from 'react-redux';

import { isEqual } from 'lodash';

import TagIcon from '@/material-icons/400-24px/tag.svg?react';
import { addColumn, removeColumn, moveColumn } from 'mastodon/actions/columns';
import { fetchPrivateBlueskyPosts } from 'mastodon/actions/private_bluesky';
import { connectHashtagStream } from 'mastodon/actions/streaming';
import { expandHashtagTimeline, clearTimeline, hashtagTimelineKey } from 'mastodon/actions/timelines';
import Column from 'mastodon/components/column';
import ColumnHeader from 'mastodon/components/column_header';
import { identityContextPropShape, withIdentity } from 'mastodon/identity_context';
import { remoteTopicFeedAccess, me, localTopicFeedAccess, privateBlueskyFeed, tagDiscovery } from 'mastodon/initial_state';
import { expandedHashtagTimeline } from 'mastodon/hashtag_timeline';
import { countUnreadPrivateBluesky, selectPrivateBlueskyEnabled, selectedPrivateBlueskySources } from 'mastodon/features/ui/util/private_bluesky';

import StatusListContainer from '../ui/containers/status_list_container';

import { HashtagHeader } from './components/hashtag_header';
import ColumnSettingsContainer from './containers/column_settings_container';

const mapStateToProps = (state, props) => {
  const local = props.params.local || (!me && remoteTopicFeedAccess !== 'public');
  const hasFeedAccess = !!me || localTopicFeedAccess === 'public';

  const includeUnlisted = !!(tagDiscovery && props.columnId && state.getIn(['settings', 'privateTagTimeline', props.columnId, 'unlisted']));
  const includeFollowers = !!(tagDiscovery && props.columnId && state.getIn(['settings', 'privateTagTimeline', props.columnId, 'followers']));
  const privateColumnId = includeUnlisted || includeFollowers ? props.columnId : undefined;
  const timelineId = hashtagTimelineKey(props.params.id, local, privateColumnId, includeUnlisted, includeFollowers);

  const includePrivateBluesky = privateBlueskyFeed && !local && props.params.id.toLowerCase() === expandedHashtagTimeline.tag.toLowerCase() && selectPrivateBlueskyEnabled(state) && !selectedPrivateBlueskySources(state).isEmpty();

  return ({
    local,
    includeUnlisted,
    includeFollowers,
    privateColumnId,
    timelineId,
    hasFeedAccess,
    includePrivateBluesky,
    unreadCount: state.getIn(['timelines', timelineId, 'unread'], 0) + (includePrivateBluesky ? countUnreadPrivateBluesky(state, timelineId, props.params.id, props.params.tags) : 0),
  });
};

class HashtagTimeline extends PureComponent {
  disconnects = [];

  static propTypes = {
    identity: identityContextPropShape,
    params: PropTypes.object.isRequired,
    columnId: PropTypes.string,
    dispatch: PropTypes.func.isRequired,
    unreadCount: PropTypes.number,
    multiColumn: PropTypes.bool,
    includePrivateBluesky: PropTypes.bool,
    includeUnlisted: PropTypes.bool,
    includeFollowers: PropTypes.bool,
    privateColumnId: PropTypes.string,
    timelineId: PropTypes.string.isRequired,
    local: PropTypes.bool,
    hasFeedAccess: PropTypes.bool,
  };

  handlePin = () => {
    const { columnId, dispatch } = this.props;

    if (columnId) {
      dispatch(removeColumn(columnId));
    } else {
      dispatch(addColumn('HASHTAG', { id: this.props.params.id }));
    }
  };

  title = () => {
    const { id } = this.props.params;
    const title  = [id];

    if (this.additionalFor('any')) {
      title.push(' ', <FormattedMessage key='any' id='hashtag.column_header.tag_mode.any'  values={{ additional: this.additionalFor('any') }} defaultMessage='or {additional}' />);
    }

    if (this.additionalFor('all')) {
      title.push(' ', <FormattedMessage key='all' id='hashtag.column_header.tag_mode.all'  values={{ additional: this.additionalFor('all') }} defaultMessage='and {additional}' />);
    }

    if (this.additionalFor('none')) {
      title.push(' ', <FormattedMessage key='none' id='hashtag.column_header.tag_mode.none' values={{ additional: this.additionalFor('none') }} defaultMessage='without {additional}' />);
    }

    return title;
  };

  additionalFor = (mode) => {
    const { tags } = this.props.params;

    if (tags && (tags[mode] || []).length > 0) {
      return tags[mode].map(tag => tag.value).join('/');
    } else {
      return '';
    }
  };

  handleMove = (dir) => {
    const { columnId, dispatch } = this.props;
    dispatch(moveColumn(columnId, dir));
  };

  handleHeaderClick = () => {
    this.column.scrollTop();
  };

  _subscribe (dispatch, id, tags = {}, local) {
    const { signedIn } = this.props.identity;

    if (!signedIn) {
      return;
    }

    let any  = (tags.any || []).map(tag => tag.value);
    let all  = (tags.all || []).map(tag => tag.value);
    let none = (tags.none || []).map(tag => tag.value);

    [id, ...any].map(tag => {
      this.disconnects.push(dispatch(connectHashtagStream(id, tag, local, status => {
        let tags = status.tags.map(tag => tag.name);

        return all.filter(tag => tags.includes(tag)).length === all.length &&
               none.filter(tag => tags.includes(tag)).length === 0;
      }, this.props.timelineId)));
    });
  }

  _unsubscribe () {
    this.disconnects.map(disconnect => disconnect());
    this.disconnects = [];
    clearInterval(this.privateBlueskyPoll);
    this.privateBlueskyPoll = null;
    clearInterval(this.privateTagPoll);
    this.privateTagPoll = null;
  }

  _unload (timelineId) {
    this._unsubscribe();
    this.props.dispatch(clearTimeline(timelineId));
  }

  expandTag = (maxId, refreshLatest = false) => {
    const { dispatch, params, local, privateColumnId, includeUnlisted, includeFollowers } = this.props;
    return dispatch(expandHashtagTimeline(params.id, { maxId, tags: params.tags, local, privateColumnId, includeUnlisted, includeFollowers, refreshLatest }));
  };

  _load() {
    const { dispatch, local, hasFeedAccess } = this.props;
    const { id, tags } = this.props.params;

    if (hasFeedAccess) {
      this._subscribe(dispatch, id, tags, local);
      this.expandTag();
      this.startPrivateBlueskyPolling();
      if (this.props.privateColumnId) this.privateTagPoll = setInterval(() => this.expandTag(undefined, true), 60_000);
    }
  }

  startPrivateBlueskyPolling = () => {
    clearInterval(this.privateBlueskyPoll);
    if (!this.props.includePrivateBluesky) return;
    this.props.dispatch(fetchPrivateBlueskyPosts());
    this.privateBlueskyPoll = setInterval(() => this.props.dispatch(fetchPrivateBlueskyPosts()), 60_000);
  };

  componentDidMount () {
    this._load();
  }

  componentDidUpdate (prevProps) {
    const { params, local } = this.props;
    const { id, tags } = prevProps.params;

    if (id !== params.id || !isEqual(tags, params.tags) || !isEqual(local, prevProps.local) || this.props.includeUnlisted !== prevProps.includeUnlisted || this.props.includeFollowers !== prevProps.includeFollowers) {
      this._unload(prevProps.timelineId);
      this._load();
    } else if (this.props.includePrivateBluesky !== prevProps.includePrivateBluesky) {
      this.startPrivateBlueskyPolling();
    }
  }

  componentWillUnmount () {
    this._unsubscribe();
  }

  setRef = c => {
    this.column = c;
  };

  handleLoadMore = maxId => {
    const { dispatch, timelineId, includePrivateBluesky } = this.props;

    if (!includePrivateBluesky) {
      this.expandTag(maxId);
      return;
    }
    dispatch((dispatch, getState) => {
      const native = getState().getIn(['timelines', timelineId]);
      if (native && (native.get('hasMore') || (maxId && native.get('items').includes(maxId) && maxId !== native.get('items').last()))) {
        const nativeMaxId = native.get('items').includes(maxId) ? maxId : native.get('items').last();
        this.expandTag(nativeMaxId);
      }
      dispatch(fetchPrivateBlueskyPosts(true));
    });
  };

  render () {
    const { unreadCount, columnId, multiColumn, timelineId, hasFeedAccess, includePrivateBluesky } = this.props;
    const { id } = this.props.params;
    const pinned = !!columnId;

    return (
      <Column bindToDocument={!multiColumn} ref={this.setRef} label={`#${id}`}>
        <ColumnHeader
          icon='hashtag'
          iconComponent={TagIcon}
          active={unreadCount > 0}
          unreadCount={unreadCount}
          title={this.title()}
          onPin={this.handlePin}
          onMove={this.handleMove}
          onClick={this.handleHeaderClick}
          pinned={pinned}
          multiColumn={multiColumn}
          showBackButton
        >
          {columnId && <ColumnSettingsContainer columnId={columnId} />}
        </ColumnHeader>

        <StatusListContainer
          prepend={pinned ? null : <HashtagHeader tagId={id} />}
          alwaysPrepend
          trackScroll={!pinned}
          scrollKey={`hashtag_timeline-${columnId}`}
          timelineId={timelineId}
          includePrivateBluesky={includePrivateBluesky}
          privateBlueskyTag={id}
          privateBlueskyTagFilters={this.props.params.tags}
          onLoadMore={this.handleLoadMore}
          initialLoadingState={hasFeedAccess}
          emptyMessage={
            hasFeedAccess ? (
              <FormattedMessage
                id='empty_column.hashtag'
                defaultMessage='There is nothing in this hashtag yet.'
              />
            ) : (
              <FormattedMessage
                id='error.no_hashtag_feed_access'
                defaultMessage='Join or log in to view and follow this hashtag.'
              />
            )
          }
          bindToDocument={!multiColumn}
        />

        <Helmet>
          <title>#{id}</title>
          <meta name='robots' content='noindex' />
        </Helmet>
      </Column>
    );
  }

}

export default connect(mapStateToProps)(withIdentity(HashtagTimeline));
