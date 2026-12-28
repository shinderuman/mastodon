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
import { expandHashtagTimeline, clearTimeline } from 'mastodon/actions/timelines';
import Column from 'mastodon/components/column';
import ColumnHeader from 'mastodon/components/column_header';
import { identityContextPropShape, withIdentity } from 'mastodon/identity_context';
import { remoteTopicFeedAccess, me, localTopicFeedAccess, privateBlueskyFeed } from 'mastodon/initial_state';
import { expandedHashtagTimeline } from 'mastodon/hashtag_timeline';
import { selectPrivateBlueskyEnabled, selectedPrivateBlueskySources } from 'mastodon/features/ui/util/private_bluesky';

import StatusListContainer from '../ui/containers/status_list_container';

import { HashtagHeader } from './components/hashtag_header';
import ColumnSettingsContainer from './containers/column_settings_container';

const mapStateToProps = (state, props) => {
  const local = props.params.local || (!me && remoteTopicFeedAccess !== 'public');
  const hasFeedAccess = !!me || localTopicFeedAccess === 'public';

  return ({
    local,
    hasFeedAccess,
    includePrivateBluesky: privateBlueskyFeed && !local && props.params.id.toLowerCase() === expandedHashtagTimeline.tag.toLowerCase() && selectPrivateBlueskyEnabled(state) && !selectedPrivateBlueskySources(state).isEmpty(),
    hasUnread: state.getIn(['timelines', `hashtag:${props.params.id}${local ? ':local' : ''}`, 'unread']) > 0,
  });
};

class HashtagTimeline extends PureComponent {
  disconnects = [];

  static propTypes = {
    identity: identityContextPropShape,
    params: PropTypes.object.isRequired,
    columnId: PropTypes.string,
    dispatch: PropTypes.func.isRequired,
    hasUnread: PropTypes.bool,
    multiColumn: PropTypes.bool,
    includePrivateBluesky: PropTypes.bool,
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
      })));
    });
  }

  _unsubscribe () {
    this.disconnects.map(disconnect => disconnect());
    this.disconnects = [];
    clearInterval(this.privateBlueskyPoll);
    this.privateBlueskyPoll = null;
  }

  _unload () {
    const { dispatch, local } = this.props;
    const { id } = this.props.params;

    this._unsubscribe();
    dispatch(clearTimeline(`hashtag:${id}${local ? ':local' : ''}`));
  }

  _load() {
    const { dispatch, local, hasFeedAccess } = this.props;
    const { id, tags } = this.props.params;

    if (hasFeedAccess) {
      this._subscribe(dispatch, id, tags, local);
      dispatch(expandHashtagTimeline(id, { tags, local }));
      this.startPrivateBlueskyPolling();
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

    if (id !== params.id || !isEqual(tags, params.tags) || !isEqual(local, prevProps.local)) {
      this._unload();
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
    const { dispatch, params, local, includePrivateBluesky } = this.props;
    const { id, tags }  = params;

    if (!includePrivateBluesky) {
      dispatch(expandHashtagTimeline(id, { maxId, tags, local }));
      return;
    }
    dispatch((dispatch, getState) => {
      const native = getState().getIn(['timelines', `hashtag:${id}${local ? ':local' : ''}`]);
      if (native && (native.get('hasMore') || (maxId && native.get('items').includes(maxId) && maxId !== native.get('items').last()))) {
        const nativeMaxId = native.get('items').includes(maxId) ? maxId : native.get('items').last();
        dispatch(expandHashtagTimeline(id, { maxId: nativeMaxId, tags, local }));
      }
      dispatch(fetchPrivateBlueskyPosts(true));
    });
  };

  render () {
    const { hasUnread, columnId, multiColumn, local, hasFeedAccess, includePrivateBluesky } = this.props;
    const { id } = this.props.params;
    const pinned = !!columnId;

    return (
      <Column bindToDocument={!multiColumn} ref={this.setRef} label={`#${id}`}>
        <ColumnHeader
          icon='hashtag'
          iconComponent={TagIcon}
          active={hasUnread}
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
          timelineId={`hashtag:${id}${local ? ':local' : ''}`}
          includePrivateBluesky={includePrivateBluesky}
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
