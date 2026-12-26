import { fromJS, Record } from 'immutable';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { replyComposeById } from '../compose';
import { editOrReplyRecentPost } from '../compose_shortcuts';
import { editStatus } from '../statuses';

vi.mock('../compose', async (importOriginal) => ({
  ...await importOriginal(),
  replyComposeById: vi.fn(id => ({ type: 'REPLY_TEST', id })),
}));
vi.mock('../statuses', async (importOriginal) => ({
  ...await importOriginal(),
  editStatus: vi.fn(id => ({ type: 'EDIT_TEST', id })),
}));

const state = Record({
  compose: fromJS({ mounted: 1, text: '', spoiler_text: '', media_attachments: [], poll: null, quoted_status_id: null }),
  meta: fromJS({ me: 'me' }),
  modal: fromJS({ stack: [] }),
  timelines: fromJS({ home: { items: ['10', '9', '8', '7'] } }),
  statuses: fromJS({
    '10': { account: 'other' },
    '9': { account: 'me', reblog: '10' },
    '8': { account: 'me' },
    '7': { account: 'me' },
  }),
})();

describe('recent post shortcuts', () => {
  beforeEach(() => { vi.clearAllMocks(); });

  it('edits or replies to the most recent authored post in the home timeline', () => {
    const dispatch = vi.fn();
    expect(editOrReplyRecentPost(false)(dispatch, () => state)).toBe(true);
    expect(editStatus).toHaveBeenCalledWith('8');
    expect(editOrReplyRecentPost(true)(dispatch, () => state)).toBe(true);
    expect(replyComposeById).toHaveBeenCalledWith('8');
  });

  it('does not replace an unsent draft or act without a matching post', () => {
    const dispatch = vi.fn();
    expect(editOrReplyRecentPost(false)(dispatch, () => state.setIn(['compose', 'text'], 'draft'))).toBe(false);
    expect(editOrReplyRecentPost(false)(dispatch, () => state.setIn(['compose', 'media_attachments'], fromJS([{ id: 'media' }])))).toBe(false);
    expect(editOrReplyRecentPost(true)(dispatch, () => state.setIn(['timelines', 'home', 'items'], fromJS(['10'])))).toBe(false);
    expect(editOrReplyRecentPost(true)(dispatch, () => state.setIn(['modal', 'stack'], fromJS([{ modalType: 'CONFIRM' }])))).toBe(false);
    expect(dispatch).not.toHaveBeenCalled();
  });
});
