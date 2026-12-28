import { debounce } from 'lodash';
import { Map as ImmutableMap, is } from 'immutable';

import api from '../api';
import { getHiddenMediaIds, updateHiddenMediaIds } from '../features/ui/util/hidden_media';

import { showAlertForError } from './alerts';

export const SETTING_CHANGE = 'SETTING_CHANGE';
export const SETTING_SAVE   = 'SETTING_SAVE';

export function changeSetting(path, value) {
  return dispatch => {
    dispatch({
      type: SETTING_CHANGE,
      path,
      value,
    });

    dispatch(saveSettings());
  };
}

export function changeMediaAttachmentVisibility(statusId, attachmentIds, mediaId, hidden) {
  return (dispatch, getState) => {
    const state = getState();
    if (!statusId || !state.getIn(['meta', 'me'])) return;

    const current = getHiddenMediaIds(state, statusId);
    const updated = updateHiddenMediaIds(current, attachmentIds, mediaId, hidden);
    if (is(current, updated)) return;

    const settings = state.getIn(['settings', 'hiddenMediaAttachments'], ImmutableMap());
    dispatch(changeSetting(['hiddenMediaAttachments'], updated.isEmpty() ? settings.delete(statusId) : settings.set(statusId, updated)));
  };
}

let saving = false;
let queued = false;

const debouncedSave = debounce((dispatch, getState) => {
  if (saving) {
    queued = true;
    return;
  }
  if (getState().getIn(['settings', 'saved']) || !getState().getIn(['meta', 'me'])) {
    return;
  }

  const settings = getState().get('settings').remove('saved');
  saving = true;

  api().put('/api/web/settings', { data: settings.toJS() })
    .then(() => dispatch({ type: SETTING_SAVE, settings }))
    .catch(error => dispatch(showAlertForError(error)))
    .finally(() => {
      saving = false;
      if (queued) {
        queued = false;
        debouncedSave(dispatch, getState);
      }
    });
}, 2000, { leading: true, trailing: true });

export function saveSettings() {
  return (dispatch, getState) => debouncedSave(dispatch, getState);
}
