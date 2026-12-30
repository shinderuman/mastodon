import PropTypes from 'prop-types';
import { PureComponent, useCallback, useState } from 'react';

import { FormattedMessage, useIntl } from 'react-intl';

import classNames from 'classnames';

import { is } from 'immutable';
import ImmutablePropTypes from 'react-immutable-proptypes';

import { debounce } from 'lodash';

import VisibilityOffIcon from '@/material-icons/400-24px/visibility_off.svg?react';
import { changeMediaAttachmentVisibility } from 'mastodon/actions/settings';
import { AltTextBadge } from 'mastodon/components/alt_text_badge';
import { Blurhash } from 'mastodon/components/blurhash';
import { Icon } from 'mastodon/components/icon';
import { MediaRetryButton } from 'mastodon/components/media_retry_button';
import { SpoilerButton } from 'mastodon/components/spoiler_button';
import { EMPTY_HIDDEN_MEDIA_IDS, getHiddenMediaIds, getVisibleMedia } from 'mastodon/features/ui/util/hidden_media';
import { formatTime } from 'mastodon/features/video';
import { useIdentity } from 'mastodon/identity_context';
import { useAppDispatch, useAppSelector } from 'mastodon/store';

import { DeckPostDisplayContext } from '../features/ui/util/deck_post_display';
import { autoPlayGif, displayMedia, useBlurhash } from '../initial_state';

const retryUrl = (url, version) => {
  if (!url || !version) return url;

  const parsed = new URL(url, window.location.href);
  if (parsed.origin !== window.location.origin) return url;

  parsed.searchParams.set('media_retry', String(version));
  return parsed.href;
};

const DEFAULT_VISIBLE_ATTACHMENTS = 4;

function HideAttachmentButton({ mediaId, number, onChange }) {
  const intl = useIntl();
  const label = intl.formatMessage({ id: 'media_gallery.hide_attachment', defaultMessage: 'Hide attachment {number}' }, { number });

  const handleClick = event => {
    event.preventDefault();
    event.stopPropagation();
    onChange(mediaId, true);
  };

  return (
    <button type='button' className='media-gallery__item-hide' title={label} aria-label={label} onClick={handleClick}>
      <Icon id='visibility-off' icon={VisibilityOffIcon} />
    </button>
  );
}

HideAttachmentButton.propTypes = {
  mediaId: PropTypes.string.isRequired,
  number: PropTypes.number.isRequired,
  onChange: PropTypes.func.isRequired,
};

function HiddenMediaControls({ attachments, onChange }) {
  const [expanded, setExpanded] = useState(false);

  const handleToggle = event => {
    event.stopPropagation();
    setExpanded(value => !value);
  };

  const restore = (event, id) => {
    event.stopPropagation();
    onChange(id, false);
  };

  return (
    <div className='media-gallery__hidden-controls'>
      <button type='button' className='media-gallery__hidden-control' aria-expanded={expanded} onClick={handleToggle}>
        <Icon id='visibility-off' icon={VisibilityOffIcon} />
        <FormattedMessage id='media_gallery.hidden_attachments' defaultMessage='{count, plural, one {# attachment hidden} other {# attachments hidden}}' values={{ count: attachments.size }} />
      </button>
      {expanded && (
        <div className='media-gallery__hidden-options'>
          {attachments.map(({ id, number }) => (
            <button key={id} type='button' className='media-gallery__hidden-control' onClick={event => restore(event, id)}>
              <FormattedMessage id='media_gallery.restore_attachment' defaultMessage='Show attachment {number}' values={{ number }} />
            </button>
          ))}
          <button type='button' className='media-gallery__hidden-control' onClick={event => restore(event, null)}>
            <FormattedMessage id='media_gallery.restore_all_attachments' defaultMessage='Show all attachments' />
          </button>
        </div>
      )}
    </div>
  );
}

HiddenMediaControls.propTypes = {
  attachments: ImmutablePropTypes.list.isRequired,
  onChange: PropTypes.func.isRequired,
};

class Item extends PureComponent {

  static propTypes = {
    attachment: ImmutablePropTypes.map.isRequired,
    lang: PropTypes.string,
    standalone: PropTypes.bool,
    index: PropTypes.number.isRequired,
    size: PropTypes.number.isRequired,
    onClick: PropTypes.func.isRequired,
    onMediaLoad: PropTypes.func.isRequired,
    onMediaError: PropTypes.func.isRequired,
    retryVersion: PropTypes.number,
    displayWidth: PropTypes.number,
    visible: PropTypes.bool.isRequired,
    autoplay: PropTypes.bool,
    hideBadges: PropTypes.bool,
    hideAction: PropTypes.node,
  };

  static defaultProps = {
    standalone: false,
    index: 0,
    size: 1,
  };

  state = {
    loaded: false,
    error: false,
  };

  handleMouseEnter = (e) => {
    if (this.hoverToPlay()) {
      e.target.play();
    }
  };

  handleMouseLeave = (e) => {
    if (this.hoverToPlay()) {
      e.target.pause();
      e.target.currentTime = 0;
    }
  };

  getAutoPlay() {
    return this.props.autoplay || autoPlayGif;
  }

  hoverToPlay () {
    const { attachment } = this.props;
    return !this.getAutoPlay() && ['gifv', 'video'].includes(attachment.get('type'));
  }

  handleClick = (e) => {
    const { index, onClick } = this.props;

    if (e.button === 0 && !(e.ctrlKey || e.metaKey)) {
      if (this.hoverToPlay()) {
        e.target.pause();
        e.target.currentTime = 0;
      }
      e.preventDefault();
      onClick(index);
    }

    e.stopPropagation();
  };

  handleImageLoad = () => {
    this.setState({ loaded: true, error: false });
    this.props.onMediaLoad(this.props.attachment.get('id'));
  };

  handleImageError = () => {
    this.setState({ loaded: false, error: true });
    this.props.onMediaError(this.props.attachment.get('id'));
  };

  render () {
    const { attachment, lang, index, size, standalone, displayWidth, visible, retryVersion, hideAction } = this.props;

    let badges = [], thumbnail;

    let width  = 50;
    let height = 100;

    if (size === 1) {
      width = 100;
    }

    if (size >= 4 || (size === 3 && index > 0)) {
      height = 50;
    }

    const description = attachment.getIn(['translation', 'description']) || attachment.get('description');

    if (description?.length > 0) {
      badges.push(<AltTextBadge key='alt' description={description} />);
    }

    if (attachment.get('type') === 'unknown' || this.state.error) {
      return (
        <div className={classNames('media-gallery__item', { standalone, 'media-gallery__item--tall': height === 100, 'media-gallery__item--wide': width === 100 })} key={attachment.get('id')}>
          <a className='media-gallery__item-thumbnail' href={attachment.get('remote_url') || attachment.get('url')} style={{ cursor: 'pointer' }} title={description} lang={lang} target='_blank' rel='noopener'>
            <Blurhash
              hash={attachment.get('blurhash')}
              className='media-gallery__preview'
              dummy={!useBlurhash}
            />
          </a>
          {hideAction}
        </div>
      );
    } else if (attachment.get('type') === 'image') {
      const previewUrl   = retryUrl(attachment.get('preview_url'), retryVersion);
      const previewWidth = attachment.getIn(['meta', 'small', 'width']);

      const originalUrl   = retryUrl(attachment.get('url'), retryVersion);
      const originalWidth = attachment.getIn(['meta', 'original', 'width']);

      const hasSize = typeof originalWidth === 'number' && typeof previewWidth === 'number';

      const srcSet = hasSize ? `${originalUrl} ${originalWidth}w, ${previewUrl} ${previewWidth}w` : null;
      const sizes  = hasSize && (displayWidth > 0) ? `${displayWidth * (width / 100)}px` : null;

      const focusX = attachment.getIn(['meta', 'focus', 'x']) || 0;
      const focusY = attachment.getIn(['meta', 'focus', 'y']) || 0;
      const x      = ((focusX /  2) + .5) * 100;
      const y      = ((focusY / -2) + .5) * 100;

      thumbnail = (
        <a
          className='media-gallery__item-thumbnail'
          href={attachment.get('remote_url') || originalUrl}
          onClick={this.handleClick}
          target='_blank'
          rel='noopener'
        >
          <img
            src={previewUrl}
            srcSet={srcSet}
            sizes={sizes}
            alt={description}
            lang={lang}
            style={{ objectPosition: `${x}% ${y}%` }}
            onLoad={this.handleImageLoad}
            onError={this.handleImageError}
          />
        </a>
      );
    } else if (['gifv', 'video'].includes(attachment.get('type'))) {
      const autoPlay = this.getAutoPlay();
      const duration = attachment.getIn(['meta', 'original', 'duration']);

      if (attachment.get('type') === 'gifv') {
        badges.push(<span key='gif' className='media-gallery__alt__label media-gallery__alt__label--non-interactive'>GIF</span>);
      } else {
        badges.push(<span key='video' className='media-gallery__alt__label media-gallery__alt__label--non-interactive'>{formatTime(Math.floor(duration))}</span>);
      }

      thumbnail = (
        <div className={classNames('media-gallery__gifv', { autoplay: autoPlay })}>
          <video
            className='media-gallery__item-gifv-thumbnail'
            aria-label={description}
            lang={lang}
            role='application'
            src={retryUrl(attachment.get('url'), retryVersion)}
            onClick={this.handleClick}
            onMouseEnter={this.handleMouseEnter}
            onMouseLeave={this.handleMouseLeave}
            onLoadedData={this.handleImageLoad}
            onError={this.handleImageError}
            autoPlay={autoPlay}
            playsInline
            loop
            muted
          />
        </div>
      );
    }

    return (
      <div className={classNames('media-gallery__item', { standalone, 'media-gallery__item--error': this.state.error, 'media-gallery__item--tall': height === 100, 'media-gallery__item--wide': width === 100 })} key={attachment.get('id')}>
        <Blurhash
          hash={attachment.get('blurhash')}
          dummy={!useBlurhash}
          className={classNames('media-gallery__preview', {
            'media-gallery__preview--hidden': visible && this.state.loaded,
          })}
        />

        {visible && thumbnail}

        {visible && badges && !this.props.hideBadges && (
          <div className='media-gallery__item__badges'>
            {badges}
          </div>
        )}
        {hideAction}
        <div />
      </div>
    );
  }

}

class MediaGallery extends PureComponent {

  static contextType = DeckPostDisplayContext;

  static propTypes = {
    sensitive: PropTypes.bool,
    statusId: PropTypes.string,
    media: ImmutablePropTypes.list.isRequired,
    lang: PropTypes.string,
    size: PropTypes.object,
    height: PropTypes.number.isRequired,
    onOpenMedia: PropTypes.func,
    defaultWidth: PropTypes.number,
    cacheWidth: PropTypes.func,
    visible: PropTypes.bool,
    autoplay: PropTypes.bool,
    onToggleVisibility: PropTypes.func,
    matchedFilters: PropTypes.arrayOf(PropTypes.string),
    hideButton: PropTypes.bool,
    hideBadges: PropTypes.bool,
    hiddenMediaIds: ImmutablePropTypes.list,
    onChangeAttachmentVisibility: PropTypes.func,
  };

  static defaultProps = {
    hiddenMediaIds: EMPTY_HIDDEN_MEDIA_IDS,
  };

  state = {
    visible: this.props.visible !== undefined ? this.props.visible : (displayMedia !== 'hide_all' && !this.props.sensitive || displayMedia === 'show_all'),
    expanded: false,
    width: this.props.defaultWidth,
    failedMediaIds: new Set(),
    retryVersions: new Map(),
  };

  componentDidMount () {
    window.addEventListener('resize', this.handleResize, { passive: true });
  }

  componentWillUnmount () {
    window.removeEventListener('resize', this.handleResize);
  }

  componentDidUpdate (prevProps) {
    const attachmentsChanged = !is(prevProps.media.map(media => media.get('id')), this.props.media.map(media => media.get('id')));
    if (prevProps.statusId !== this.props.statusId && this.state.expanded) {
      this.setState({ expanded: false });
    }
    if ((attachmentsChanged || prevProps.sensitive !== this.props.sensitive) && this.props.visible === undefined) {
      this.setState({ visible: displayMedia !== 'hide_all' && !this.props.sensitive || displayMedia === 'show_all' });
    } else if (!is(prevProps.visible, this.props.visible) && this.props.visible !== undefined) {
      this.setState({ visible: this.props.visible });
    }
  }

  handleResize = debounce(() => {
    if (this.node) {
      this._setDimensions();
    }
  }, 250, {
    trailing: true,
  });

  handleOpen = () => {
    if (this.props.onToggleVisibility) {
      this.props.onToggleVisibility();
    } else {
      this.setState({ visible: !this.state.visible });
    }
  };

  handleClick = (index) => {
    const media = getVisibleMedia(this.props.media, this.props.hiddenMediaIds);
    this.props.onOpenMedia?.(media, index, this.props.lang);
  };

  handleToggleExpanded = event => {
    event.stopPropagation();
    this.setState(({ expanded }) => ({ expanded: !expanded }));
  };

  handleMediaLoad = id => {
    this.setState(({ failedMediaIds }) => {
      if (!failedMediaIds.has(id)) return null;

      const next = new Set(failedMediaIds);
      next.delete(id);
      return { failedMediaIds: next };
    });
  };

  handleMediaError = id => {
    this.setState(({ failedMediaIds }) => failedMediaIds.has(id) ? null : {
      failedMediaIds: new Set([...failedMediaIds, id]),
    });
  };

  handleMediaRetry = ids => {
    const version = Date.now();
    this.setState(({ retryVersions }) => {
      const next = new Map(retryVersions);
      ids.forEach(id => next.set(id, version));
      return { retryVersions: next };
    });
  };

  handleRef = c => {
    this.node = c;

    if (this.node) {
      this._setDimensions();
    }
  };

  _setDimensions () {
    const width = this.node.offsetWidth;

    // offsetWidth triggers a layout, so only calculate when we need to
    if (this.props.cacheWidth) {
      this.props.cacheWidth(width);
    }

    this.setState({
      width: width,
    });
  }

  isFullSizeEligible(media) {
    return media.size === 1 && media.getIn([0, 'meta', 'small', 'aspect']);
  }

  render () {
    const { media: allMedia, lang, sensitive, defaultWidth, autoplay, matchedFilters, hideButton, hideBadges, statusId, hiddenMediaIds, onChangeAttachmentVisibility } = this.props;
    const visibleMedia = getVisibleMedia(allMedia, hiddenMediaIds);
    const hiddenAttachments = allMedia.map((attachment, index) => ({ id: attachment.get('id'), number: index + 1 })).filter(({ id }) => hiddenMediaIds.includes(id));
    const hiddenControls = onChangeAttachmentVisibility && hiddenAttachments.size > 0 ? <HiddenMediaControls attachments={hiddenAttachments} onChange={onChangeAttachmentVisibility} /> : null;
    if (visibleMedia.isEmpty()) return hiddenControls;
    const { showGallery: expandMedia, stackImages, showAllAttachments } = this.context;
    const canCollapse = !showAllAttachments && visibleMedia.size > DEFAULT_VISIBLE_ATTACHMENTS;
    const media = canCollapse && !this.state.expanded ? visibleMedia.take(DEFAULT_VISIBLE_ATTACHMENTS) : visibleMedia;
    const visible = expandMedia || this.state.visible;
    const width = this.state.width || defaultWidth;

    let children;

    const fullSize = this.isFullSizeEligible(media);
    const style = stackImages ? { display: 'block' } : media.size > 4 ? {
      gridTemplateRows: `repeat(${Math.ceil(media.size / 2)}, minmax(0, 1fr))`,
      aspectRatio: `3 / ${Math.ceil(media.size / 2)}`,
    } : {
      aspectRatio: fullSize ? `${media.getIn([0, 'meta', 'small', 'aspect'])}` : '3 / 2',
    };

    const size     = media.size;
    const uncached = media.every(attachment => attachment.get('type') === 'unknown' || this.state.failedMediaIds.has(attachment.get('id')));
    const retryIds = media.filter(attachment => attachment.get('remote_url') && (attachment.get('type') === 'unknown' || this.state.failedMediaIds.has(attachment.get('id')))).map(attachment => attachment.get('id')).toArray();
    const retryAction = statusId && retryIds.length > 0 ? <MediaRetryButton statusId={statusId} mediaIds={retryIds} onRetry={this.handleMediaRetry} /> : null;

    const renderItem = (attachment, index, standalone = false) => {
      const id = attachment.get('id');
      const retryVersion = this.state.retryVersions.get(id);
      const number = allMedia.findIndex(item => item.get('id') === id) + 1;
      const hideAction = onChangeAttachmentVisibility && size > 1 && (visible || uncached) ? <HideAttachmentButton mediaId={id} number={number} onChange={onChangeAttachmentVisibility} /> : null;
      return <Item key={`${id}:${retryVersion ?? 0}`} standalone={standalone} autoplay={autoplay} onClick={this.handleClick} onMediaLoad={this.handleMediaLoad} onMediaError={this.handleMediaError} retryVersion={retryVersion} attachment={attachment} index={index} lang={lang} size={size} displayWidth={width} visible={visible || uncached} hideBadges={hideBadges} hideAction={hideAction} />;
    };

    if (fullSize) {
      children = renderItem(media.get(0), 0, true);
    } else {
      children = media.map((attachment, index) => renderItem(attachment, index));
    }

    return (
      <>
        <div className={classNames('media-gallery', `media-gallery--layout-${size}`, { 'media-gallery--retryable': uncached && retryAction })} style={style} ref={this.handleRef}>
          {children}

          {(!visible || uncached) && <SpoilerButton uncached={uncached} retryAction={uncached ? retryAction : undefined} sensitive={!expandMedia && sensitive} onClick={this.handleOpen} matchedFilters={matchedFilters} />}

          {(visible && !uncached && (!hideButton || retryAction)) && (
            <div className='media-gallery__actions'>
              {!hideButton && <button className='media-gallery__actions__pill' onClick={this.handleOpen}><FormattedMessage id='media_gallery.hide' defaultMessage='Hide' /></button>}
              {retryAction}
            </div>
          )}
          {size <= 4 && <div />}
        </div>
        {canCollapse && (
          <button type='button' className='media-gallery__expand-control' aria-expanded={this.state.expanded} onClick={this.handleToggleExpanded}>
            {this.state.expanded ? (
              <FormattedMessage id='media_gallery.collapse_attachments' defaultMessage='Show fewer attachments' />
            ) : (
              <FormattedMessage id='media_gallery.expand_attachments' defaultMessage='Show {count, plural, one {# more attachment} other {# more attachments}}' values={{ count: visibleMedia.size - DEFAULT_VISIBLE_ATTACHMENTS }} />
            )}
          </button>
        )}
        {hiddenControls}
      </>
    );
  }

}

export default MediaGallery;

export function StatusMediaGallery(props) {
  const { statusId, media } = props;
  const { signedIn } = useIdentity();
  const dispatch = useAppDispatch();
  const hiddenMediaIds = useAppSelector(state => getHiddenMediaIds(state, statusId));
  const handleChangeAttachmentVisibility = useCallback((id, hidden) => {
    dispatch(changeMediaAttachmentVisibility(statusId, media.map(attachment => attachment.get('id')), id, hidden));
  }, [dispatch, statusId, media]);

  return <MediaGallery {...props} hiddenMediaIds={hiddenMediaIds} onChangeAttachmentVisibility={signedIn && statusId ? handleChangeAttachmentVisibility : undefined} />;
}

StatusMediaGallery.propTypes = MediaGallery.propTypes;
