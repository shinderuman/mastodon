import { fromJS } from 'immutable';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { submitCompose } from '../compose';

const { request } = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock('mastodon/api', async (importOriginal) => ({
  ...await importOriginal(),
  default: () => ({ request }),
}));

const draft = fromJS({
  compose: {
    id: null, text: 'post', media_attachments: [],
    privacy: 'unlisted', quote_policy: 'public', idempotencyKey: 'test',
  },
});

describe('one-shot private submission', () => {
  beforeEach(() => {
    request.mockReset();
    request.mockImplementation(() => new Promise(() => {}));
  });

  it('applies private and nobody only to the requested new post', () => {
    const dispatch = vi.fn();
    submitCompose(undefined, { forcePrivate: true })(dispatch, () => draft);
    expect(request).toHaveBeenLastCalledWith(expect.objectContaining({
      method: 'post',
      data: expect.objectContaining({ visibility: 'private', quote_approval_policy: 'nobody' }),
    }));
    submitCompose()(dispatch, () => draft);
    expect(request).toHaveBeenLastCalledWith(expect.objectContaining({
      method: 'post',
      data: expect.objectContaining({ visibility: 'unlisted', quote_approval_policy: 'public' }),
    }));
    expect(draft.getIn(['compose', 'privacy'])).toBe('unlisted');
  });

  it('retains the visibility and quote policy of a post being edited', () => {
    submitCompose(undefined, { forcePrivate: true })(vi.fn(), () => draft.setIn(['compose', 'id'], '123'));
    expect(request).toHaveBeenLastCalledWith(expect.objectContaining({
      url: '/api/v1/statuses/123', method: 'put',
      data: expect.objectContaining({ visibility: 'unlisted', quote_approval_policy: 'public' }),
    }));
  });
});
