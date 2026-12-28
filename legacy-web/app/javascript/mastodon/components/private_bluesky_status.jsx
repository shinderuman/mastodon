import { useState, useCallback } from 'react';
import { useIntl } from 'react-intl';

import StarIcon from '@/material-icons/400-24px/star-fill.svg?react';
import StarBorderIcon from '@/material-icons/400-24px/star.svg?react';
import { openModal } from 'mastodon/actions/modal';
import { togglePrivateBlueskyFavourite } from 'mastodon/actions/private_bluesky';
import { Avatar } from 'mastodon/components/avatar';
import { ContentWarning } from 'mastodon/components/content_warning';
import { Hotkeys } from 'mastodon/components/hotkeys';
import { IconButton } from 'mastodon/components/icon_button';
import { StatusMediaGallery } from 'mastodon/components/media_gallery';
import { RelativeTimestamp } from 'mastodon/components/relative_timestamp';
import { getHiddenMediaIds, getVisibleMedia } from 'mastodon/features/ui/util/hidden_media';
import { useAppDispatch, useAppSelector } from 'mastodon/store';

export function PrivateBlueskyStatus({ id, deckPresentation = {} }) {
  const status = useAppSelector(state => state.statuses.get(id));
  const account = useAppSelector(state => state.accounts.get(status?.get('account')));
  const hiddenMediaIds = useAppSelector(state => getHiddenMediaIds(state, id));
  const dispatch = useAppDispatch();
  const intl = useIntl();
  const [saving, setSaving] = useState(false);
  const [revealed, setRevealed] = useState(false);

  const toggleFavourite = useCallback(async event => {
    event?.preventDefault();
    event?.stopPropagation();
    if (saving) return;
    setSaving(true);
    try {
      await dispatch(togglePrivateBlueskyFavourite(id));
    } finally {
      setSaving(false);
    }
  }, [dispatch, id, saving]);

  const openMedia = useCallback((media, index, lang) => {
    dispatch(openModal({ modalType: 'MEDIA', modalProps: { media, index, lang } }));
  }, [dispatch]);

  const openFirstMedia = useCallback(event => {
    event.preventDefault();
    if (!status) return;
    const visible = getVisibleMedia(status.get('media_attachments'), hiddenMediaIds);
    if (visible.size) openMedia(visible, 0, status.get('language'));
  }, [hiddenMediaIds, openMedia, status]);

  const openOriginal = useCallback(event => {
    event.preventDefault();
    if (status) window.open(status.get('url'), '_blank', 'noopener');
  }, [status]);

  if (!status || !account) return null;

  const sensitive = status.get('sensitive');
  const expanded = !sensitive || revealed || deckPresentation.expandContentWarnings || deckPresentation.hidePostText;
  const media = status.get('media_attachments');
  const favourited = status.get('favourited');
  const favouriteLabel = intl.formatMessage(favourited ? { id: 'status.unfavourite', defaultMessage: 'Unfavorite' } : { id: 'status.favourite', defaultMessage: 'Favorite' });

  return (
    <Hotkeys handlers={{ favourite: toggleFavourite, openMedia: openFirstMedia, open: openOriginal }} focusable>
      <div className='status__wrapper status__wrapper-private focusable' tabIndex={0} aria-label={account.display_name || account.acct} data-nosnippet>
        <div className='status status-private private-bluesky-status' data-id={id}>
          <div className='status__info'>
            <a className='status__display-name' href={account.url} target='_blank' rel='noopener noreferrer'>
              <div className='status__avatar'><Avatar account={account} size={46} /></div>
              <span className='display-name'>
                <bdi><strong className='display-name__html'>{account.display_name || account.acct}</strong></bdi>
                <span className='display-name__account'>@{account.acct}</span>
              </span>
            </a>
            <a className='status__relative-time' href={status.get('url')} target='_blank' rel='noopener noreferrer' title='Bluesky'>
              <RelativeTimestamp timestamp={status.get('created_at')} />
            </a>
          </div>
          {!deckPresentation.hidePostText && <ContentWarning status={status} expanded={expanded} onClick={() => setRevealed(value => !value)} />}
          {expanded && (
            <>
              {!deckPresentation.hidePostText && <div className='status__content'><p style={{ whiteSpace: 'pre-wrap' }}>{status.get('private_bluesky_text')}</p></div>}
              {media.size > 0 && (
                <StatusMediaGallery
                  statusId={id}
                  media={media}
                  lang={status.get('language')}
                  sensitive={sensitive}
                  height={110}
                  onOpenMedia={openMedia}
                  hideButton={deckPresentation.hideMediaButtons}
                  hideBadges={deckPresentation.hideAltLabels}
                />
              )}
            </>
          )}
          {!deckPresentation.hideActionBar && (
            <div className='status__action-bar'>
              <IconButton className='status__action-bar__button star-icon' active={favourited} title={favouriteLabel} icon='star' iconComponent={favourited ? StarIcon : StarBorderIcon} disabled={saving} onClick={toggleFavourite} />
            </div>
          )}
        </div>
      </div>
    </Hotkeys>
  );
}
