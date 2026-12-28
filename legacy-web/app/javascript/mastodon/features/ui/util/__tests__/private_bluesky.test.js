import { List as ImmutableList, fromJS } from 'immutable';

import { mergePrivateBlueskyTimeline, privateBlueskyPostId } from '../private_bluesky';

describe('private Bluesky timeline', () => {
  it('merges private posts by their dates while retaining native IDs and gap markers', () => {
    const statuses = fromJS({
      '900': { created_at: '2026-12-28T12:00:00Z' },
      '800': { created_at: '2026-12-28T11:00:00Z' },
      '700': { created_at: '2026-12-28T10:00:00Z' },
      'private-bluesky-1': { created_at: '2026-12-28T12:30:00Z' },
      'private-bluesky-2': { created_at: '2026-12-28T11:15:00Z' },
      'private-bluesky-3': { created_at: '2026-12-28T09:30:00Z' },
    });
    const native = ImmutableList(['900', null, '800', '700']);
    const external = ImmutableList(['private-bluesky-3', 'private-bluesky-1', 'private-bluesky-2']);
    expect(mergePrivateBlueskyTimeline(native, external, statuses).toArray()).toEqual(['private-bluesky-1', '900', null, 'private-bluesky-2', '800', '700', 'private-bluesky-3']);
    expect(privateBlueskyPostId('private-bluesky-1')).toBe(true);
    expect(privateBlueskyPostId('900')).toBe(false);
  });
});
