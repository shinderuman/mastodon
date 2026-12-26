import { debounce } from 'lodash';

import api from '../api';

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
