import PropTypes from 'prop-types';
import { Children, cloneElement, forwardRef, PureComponent } from 'react';

import { useLocation } from 'react-router-dom';

import { List as ImmutableList } from 'immutable';
import { connect } from 'react-redux';

import { supportsPassiveEvents } from 'detect-passive-events';
import { throttle } from 'lodash';

import { ScrollContainer } from 'mastodon/containers/scroll_container';
import { useIdentity } from 'mastodon/identity_context';
import { useDeckColumn, useDeckSplitView } from '../../features/ui/util/deck_context';
import { captureDeckScrollPosition, deckScrollTop, readDeckScrollPosition, saveDeckScrollPosition, deckScrollScope, useDeckFollowNewPosts } from '../../features/ui/util/deck_scroll';

import IntersectionObserverArticleContainer from '../../containers/intersection_observer_article_container';
import { attachFullscreenListener, detachFullscreenListener, isFullscreen } from '../../features/ui/util/fullscreen';
import { DeckPostDisplayContext, defaultDeckPostDisplay } from '../../features/ui/util/deck_post_display';
import IntersectionObserverWrapper from '../../features/ui/util/intersection_observer_wrapper';

import { LoadMore } from '../load_more';
import { LoadPending } from '../load_pending';
import { LoadingIndicator } from '../loading_indicator';
import { Scrollable, ItemList } from './components';

const MOUSE_IDLE_DELAY = 300;

const listenerOptions = supportsPassiveEvents ? { passive: true } : false;

/**
 *
 * @param {import('mastodon/store').RootState} state
 * @param {*} props
 */
const mapStateToProps = (state, { scrollKey }) => {
  return {
    preventScroll: scrollKey === state.dropdownMenu.scrollKey,
  };
};

// This component only exists to be able to call useLocation()
const IOArticleContainerWrapper = ({id, index, listLength, intersectionObserverWrapper, trackScroll, scrollKey, children}) => {
  const location = useLocation();

  return (
    <DeckPostDisplayContext.Provider value={children?.props?.deckPresentation ?? defaultDeckPostDisplay}>
      <IntersectionObserverArticleContainer
        id={id}
        index={index}
        listLength={listLength}
        intersectionObserverWrapper={intersectionObserverWrapper}
        saveHeightKey={trackScroll ? `${location.key}:${scrollKey}` : null}
      >
        {children}
      </IntersectionObserverArticleContainer>
    </DeckPostDisplayContext.Provider>
  );
};

IOArticleContainerWrapper.propTypes =  {
  id: PropTypes.oneOfType([PropTypes.string, PropTypes.number]),
  index: PropTypes.oneOfType([PropTypes.string, PropTypes.number]),
  listLength: PropTypes.oneOfType([PropTypes.string, PropTypes.number]),
  scrollKey: PropTypes.string.isRequired,
  intersectionObserverWrapper: PropTypes.object.isRequired,
  trackScroll: PropTypes.bool.isRequired,
  children: PropTypes.node,
};

class ScrollableList extends PureComponent {

  static propTypes = {
    scrollKey: PropTypes.string.isRequired,
    onLoadMore: PropTypes.func,
    onLoadPending: PropTypes.func,
    onScrollToTop: PropTypes.func,
    onScroll: PropTypes.func,
    trackScroll: PropTypes.bool,
    isLoading: PropTypes.bool,
    showLoading: PropTypes.bool,
    hasMore: PropTypes.bool,
    numPending: PropTypes.number,
    prepend: PropTypes.node,
    append: PropTypes.node,
    alwaysPrepend: PropTypes.bool,
    emptyMessage: PropTypes.node,
    children: PropTypes.node,
    bindToDocument: PropTypes.bool,
    preventScroll: PropTypes.bool,
    footer: PropTypes.node,
    className: PropTypes.string,
    deckScrollKey: PropTypes.string,
    followNewPosts: PropTypes.bool,
  };

  static defaultProps = {
    trackScroll: true,
    followNewPosts: true,
  };

  state = {
    fullscreen: null,
    cachedMediaWidth: 250, // Default media/card width using default Mastodon theme
  };

  intersectionObserverWrapper = new IntersectionObserverWrapper();

  handleScroll = throttle(() => {
    if (this.node) {
      if (this.restorePosition) {
        this.props.onScroll?.(!this.props.followNewPosts);
        return;
      }
      this.savePosition();
      const scrollTop = this.getScrollTop();
      const scrollHeight = this.getScrollHeight();
      const clientHeight = this.getClientHeight();
      const offset = scrollHeight - scrollTop - clientHeight;

      if (scrollTop > 0 && offset < 400 && this.props.onLoadMore && this.props.hasMore && !this.props.isLoading) {
        this.props.onLoadMore();
      }

      const atTop = this.props.followNewPosts ? scrollTop < 100 : scrollTop <= 1;
      if (atTop && this.props.onScrollToTop) {
        this.props.onScrollToTop(!this.props.followNewPosts);
      } else if (this.props.onScroll) {
        this.props.onScroll(!this.props.followNewPosts);
      }

      if (!this.lastScrollWasSynthetic) {
        // If the last scroll wasn't caused by setScrollTop(), assume it was
        // intentional and cancel any pending scroll reset on mouse idle
        this.scrollToTopOnMouseIdle = false;
      }
      this.lastScrollWasSynthetic = false;
    }
  }, 150, {
    trailing: true,
  });

  mouseIdleTimer = null;
  mouseMovedRecently = false;
  lastScrollWasSynthetic = false;
  scrollToTopOnMouseIdle = false;

  _getScrollingElement = () => {
    if (this.props.bindToDocument) {
      return (document.scrollingElement || document.body);
    } else {
      return this.node;
    }
  };

  setScrollTop = newScrollTop => {
    if (this.getScrollTop() !== newScrollTop) {
      this.lastScrollWasSynthetic = true;

      this._getScrollingElement().scrollTop = newScrollTop;
    }
  };

  clearMouseIdleTimer = () => {
    if (this.mouseIdleTimer === null) {
      return;
    }

    clearTimeout(this.mouseIdleTimer);
    this.mouseIdleTimer = null;
  };

  handleMouseMove = throttle(() => {
    // As long as the mouse keeps moving, clear and restart the idle timer.
    this.clearMouseIdleTimer();
    this.mouseIdleTimer = setTimeout(this.handleMouseIdle, MOUSE_IDLE_DELAY);

    if (this.props.followNewPosts && !this.mouseMovedRecently && this.getScrollTop() === 0) {
      // Only set if we just started moving and are scrolled to the top.
      this.scrollToTopOnMouseIdle = true;
    }

    // Save setting this flag for last, so we can do the comparison above.
    this.mouseMovedRecently = true;
  }, MOUSE_IDLE_DELAY / 2);

  handleWheel = throttle(() => {
    this.scrollToTopOnMouseIdle = false;
  }, 150, {
    trailing: true,
  });

  handleMouseIdle = () => {
    if (this.props.followNewPosts && this.scrollToTopOnMouseIdle && !this.props.preventScroll && !this.restorePosition) {
      this.setScrollTop(0);
    }

    this.mouseMovedRecently = false;
    this.scrollToTopOnMouseIdle = false;
  };

  componentDidMount () {
    this.attachScrollListener();
    this.attachIntersectionObserver();

    attachFullscreenListener(this.onFullScreenChange);

    if (this.props.deckScrollKey) {
      this.restorePosition = readDeckScrollPosition(this.props.deckScrollKey);
      window.addEventListener('pagehide', this.savePosition);
      this.node.addEventListener('wheel', this.cancelRestore, listenerOptions);
      this.node.addEventListener('pointerdown', this.cancelRestore, listenerOptions);
      this.node.addEventListener('keydown', this.cancelRestore);
      this.restoreDeckPosition();
    }

    // Handle initial scroll position
    this.handleScroll();
  }

  savePosition = () => {
    if (!this.props.deckScrollKey || !this.node || this.restorePosition || this.props.showLoading || !Children.count(this.props.children)) return;
    saveDeckScrollPosition(this.props.deckScrollKey, captureDeckScrollPosition(this.node, this.props.followNewPosts));
  };

  cancelRestore = () => {
    if (!this.restorePosition) return;
    this.restorePosition = null;
    this.handleScroll();
  };

  restoreDeckPosition = () => {
    const position = this.restorePosition;
    if (!position || !this.node) return;
    if (this.props.isLoading || this.props.showLoading) {
      if (this.restoreRequest !== undefined) this.restoreWasLoading = true;
      return;
    }

    // Some lists issue their initial request after the child mounts.
    if (!Children.count(this.props.children) && !this.props.hasMore && position.anchors.length) return;
    const top = deckScrollTop(this.node, position);
    const maxTop = Math.max(0, this.getScrollHeight() - this.getClientHeight());
    if (top !== null && top <= maxTop) {
      this.restorePosition = null;
      this.setScrollTop(top);
      this.handleScroll();
      return;
    }

    // Older pages are fetched until the saved article is available. If a
    // request cannot advance the list, stop rather than retrying endlessly.
    const signature = JSON.stringify(Children.map(this.props.children, child => child.key));
    if (this.props.hasMore && this.props.onLoadMore) {
      if (signature !== this.restoreRequest) {
        this.restoreRequest = signature;
        this.restoreWasLoading = false;
        this.props.onLoadMore();
        return;
      }
      if (!this.restoreWasLoading) return;
    }

    this.restorePosition = null;
    this.setScrollTop(Math.min(top ?? position.top, maxTop));
    this.handleScroll();
  };

  getScrollPosition = () => {
    if (this.node && (this.getScrollTop() > 0 || this.mouseMovedRecently || !this.props.followNewPosts)) {
      return { height: this.getScrollHeight(), top: this.getScrollTop() };
    } else {
      return null;
    }
  };

  getScrollTop = () => {
    return this._getScrollingElement().scrollTop;
  };

  getScrollHeight = () => {
    return this._getScrollingElement().scrollHeight;
  };

  getClientHeight = () => {
    return this._getScrollingElement().clientHeight;
  };

  updateScrollBottom = (snapshot) => {
    const newScrollTop = this.getScrollHeight() - snapshot;

    this.setScrollTop(newScrollTop);
  };

  getSnapshotBeforeUpdate (prevProps) {
    const someItemInserted = Children.count(prevProps.children) > 0 &&
      Children.count(prevProps.children) < Children.count(this.props.children) &&
      this.getFirstChildKey(prevProps) !== this.getFirstChildKey(this.props);
    const pendingChanged = (prevProps.numPending > 0) !== (this.props.numPending > 0);

    const keepPosition = !this.props.followNewPosts || this.getScrollTop() > 0 || this.mouseMovedRecently || this.props.preventScroll;
    if (this.props.deckScrollKey && !this.restorePosition && this.node && keepPosition &&
        (prevProps.children !== this.props.children || pendingChanged)) {
      const position = captureDeckScrollPosition(this.node, false);
      if (position.anchors.length) return position;
    }
    if (pendingChanged || someItemInserted && keepPosition) {
      return this.getScrollHeight() - this.getScrollTop();
    } else {
      return null;
    }
  }

  componentDidUpdate (prevProps, prevState, snapshot) {
    // Reset the scroll position when a new child comes in in order not to
    // jerk the scrollbar around if you're already scrolled down the page.
    if (this.restorePosition) {
      this.restoreDeckPosition();
    } else if (snapshot !== null) {
      this.setScrollTop(typeof snapshot === 'number'
        ? this.getScrollHeight() - snapshot
        : deckScrollTop(this.node, snapshot) ?? snapshot.top);
    }
    if (prevProps.followNewPosts !== this.props.followNewPosts) this.handleScroll();
    this.savePosition();
  }

  cacheMediaWidth = (width) => {
    if (width && this.state.cachedMediaWidth !== width) {
      this.setState({ cachedMediaWidth: width });
    }
  };

  componentWillUnmount () {
    this.savePosition();
    window.removeEventListener('pagehide', this.savePosition);
    this.node?.removeEventListener('wheel', this.cancelRestore);
    this.node?.removeEventListener('pointerdown', this.cancelRestore);
    this.node?.removeEventListener('keydown', this.cancelRestore);
    this.handleScroll.cancel();
    this.handleWheel.cancel();
    this.handleMouseMove.cancel();
    this.clearMouseIdleTimer();
    this.detachScrollListener();
    this.detachIntersectionObserver();

    detachFullscreenListener(this.onFullScreenChange);
  }

  onFullScreenChange = () => {
    this.setState({ fullscreen: isFullscreen() });
  };

  attachIntersectionObserver () {
    let nodeOptions = {
      root: this.node,
      rootMargin: '300% 0px',
    };

    this.intersectionObserverWrapper
      .connect(this.props.bindToDocument ? {} : nodeOptions);
  }

  detachIntersectionObserver () {
    this.intersectionObserverWrapper.disconnect();
  }

  attachScrollListener () {
    if (this.props.bindToDocument) {
      document.addEventListener('scroll', this.handleScroll);
      document.addEventListener('wheel', this.handleWheel,  listenerOptions);
    } else {
      this.node.addEventListener('scroll', this.handleScroll);
      this.node.addEventListener('wheel', this.handleWheel, listenerOptions);
    }
  }

  detachScrollListener () {
    if (this.props.bindToDocument) {
      document.removeEventListener('scroll', this.handleScroll);
      document.removeEventListener('wheel', this.handleWheel, listenerOptions);
    } else if (this.node) {
      this.node.removeEventListener('scroll', this.handleScroll);
      this.node.removeEventListener('wheel', this.handleWheel, listenerOptions);
    }
  }

  getFirstChildKey (props) {
    const { children } = props;
    let firstChild     = children;

    if (children instanceof ImmutableList) {
      firstChild = children.get(0);
    } else if (Array.isArray(children)) {
      firstChild = children[0];
    }

    return firstChild && firstChild.key;
  }

  setRef = (c) => {
    this.node = c;
  };

  handleLoadMore = e => {
    e.preventDefault();
    this.props.onLoadMore();
  };

  handleLoadPending = e => {
    e.preventDefault();
    this.props.onLoadPending();
    // Prevent the weird scroll-jumping behavior, as we explicitly don't want to
    // scroll to top, and we know the scroll height is going to change
    this.scrollToTopOnMouseIdle = false;
    this.lastScrollWasSynthetic = false;
    this.clearMouseIdleTimer();
    this.mouseIdleTimer = setTimeout(this.handleMouseIdle, MOUSE_IDLE_DELAY);
    this.mouseMovedRecently = true;
  };

  render () {
    const { children, scrollKey, className, trackScroll, showLoading, isLoading, hasMore, numPending, prepend, alwaysPrepend, append, footer, emptyMessage, onLoadMore } = this.props;
    const { fullscreen } = this.state;
    const childrenCount = Children.count(children);

    const loadMore     = (hasMore && onLoadMore) ? <LoadMore visible={!isLoading} onClick={this.handleLoadMore} /> : null;
    const loadPending  = (numPending > 0) ? <LoadPending count={numPending} onClick={this.handleLoadPending} /> : null;
    let scrollableArea = null;

    if (showLoading) {
      scrollableArea = (
        <Scrollable ref={this.setRef}>
          {prepend}

          <ItemList isLoading />

          {footer}
        </Scrollable>
      );
    } else if (isLoading || childrenCount > 0 || numPending > 0 || hasMore || !emptyMessage) {
      scrollableArea = (
        <Scrollable fullscreen={fullscreen} ref={this.setRef} onMouseMove={this.handleMouseMove}>
          {prepend}

          <ItemList className={className}>
            {loadPending}

            {Children.map(this.props.children, (child, index) => (
              <IOArticleContainerWrapper
                key={child.key}
                id={child.key}
                index={index}
                listLength={childrenCount}
                intersectionObserverWrapper={this.intersectionObserverWrapper}
                trackScroll={trackScroll}
                scrollKey={scrollKey}
              >
                {cloneElement(child, {
                  getScrollPosition: this.getScrollPosition,
                  updateScrollBottom: this.updateScrollBottom,
                  cachedMediaWidth: this.state.cachedMediaWidth,
                  cacheMediaWidth: this.cacheMediaWidth,
                })}
              </IOArticleContainerWrapper>
            ))}

            {loadMore}

            {!hasMore && append}
          </ItemList>

          {footer}
        </Scrollable>
      );
    } else {
      scrollableArea = (
        <Scrollable fullscreen={fullscreen} ref={this.setRef}>
          {alwaysPrepend && prepend}

          <div className='empty-column-indicator'>
            <span>{emptyMessage}</span>
          </div>

          {footer}
        </Scrollable>
      );
    }

    if (trackScroll && !this.props.deckScrollKey) {
      return (
        <ScrollContainer scrollKey={scrollKey} childRef={this.setRef}>
          {scrollableArea}
        </ScrollContainer>
      );
    } else {
      return scrollableArea;
    }
  }

}

const ConnectedScrollableList = connect(mapStateToProps, null, null, { forwardRef: true })(ScrollableList);

const DeckScrollableList = forwardRef(
  /** @param {React.ComponentProps<typeof ConnectedScrollableList>} props */
  (props, ref) => {
    const deck = useDeckColumn();
    const { accountId } = useIdentity();
    const scope = deckScrollScope(useDeckSplitView());
    const followNewPosts = useDeckFollowNewPosts();
    const key = accountId && deck && !props.bindToDocument ? `${accountId}:${deck.uuid}:${scope}:${props.scrollKey}` : undefined;
    return <ConnectedScrollableList {...props} ref={ref} key={key} deckScrollKey={key} followNewPosts={key ? followNewPosts : true} />;
  });
DeckScrollableList.displayName = 'DeckScrollableList';
DeckScrollableList.propTypes = ScrollableList.propTypes;

export default DeckScrollableList;
