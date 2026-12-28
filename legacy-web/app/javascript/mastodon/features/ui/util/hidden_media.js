import { List as ImmutableList } from 'immutable';

export const EMPTY_HIDDEN_MEDIA_IDS = ImmutableList();

export function getHiddenMediaIds(state, statusId) {
  return state.getIn(['settings', 'hiddenMediaAttachments', statusId], EMPTY_HIDDEN_MEDIA_IDS);
}

export function getVisibleMedia(media, hiddenIds = EMPTY_HIDDEN_MEDIA_IDS) {
  return hiddenIds.isEmpty() ? media : media.filter(attachment => !hiddenIds.includes(attachment.get('id')));
}

export function updateHiddenMediaIds(currentIds, attachmentIds, mediaId, hidden) {
  const ids = currentIds.filter(id => attachmentIds.includes(id));

  if (!hidden) return mediaId === null ? EMPTY_HIDDEN_MEDIA_IDS : ids.filterNot(id => id === mediaId);

  // Keep at least one attachment visible, including when the same post
  // is being displayed in several columns.
  if (!attachmentIds.includes(mediaId) || ids.includes(mediaId) || attachmentIds.size - ids.size <= 1) return currentIds;

  return ids.push(mediaId);
}
