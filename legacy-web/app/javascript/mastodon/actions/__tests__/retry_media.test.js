import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { importFetchedStatuses } from '../importer';
import { retryStatusMedia } from '../statuses_typed';

const { get } = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('mastodon/api', async importOriginal => ({
  ...await importOriginal(),
  default: () => ({ get }),
}));
vi.mock('../importer', async importOriginal => ({
  ...await importOriginal(),
  importFetchedStatuses: vi.fn(statuses => ({ type: 'TEST_IMPORT_STATUSES', statuses })),
}));

const proxyOptions = {
  cache: 'no-store',
  credentials: 'same-origin',
  redirect: 'manual',
};

describe('manual media redownload', () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => vi.unstubAllGlobals());

  it('requests only the selected attachments and imports the refreshed status', async () => {
    const fetch = vi.fn().mockResolvedValue({ type: 'opaqueredirect' });
    vi.stubGlobal('fetch', fetch);
    const post = { id: 'post', media_attachments: [{ id: '1', type: 'image', url: '/media/1.png' }, { id: '2', type: 'image', url: '/media/2.png' }] };
    get.mockResolvedValue({ data: post });
    const dispatch = vi.fn();

    expect(await retryStatusMedia({ statusId: 'post', mediaIds: ['1'] })(dispatch, () => null)).toEqual(['1']);
    expect(fetch).toHaveBeenCalledExactlyOnceWith('/media_proxy/1/small', proxyOptions);
    expect(get).toHaveBeenCalledWith('/api/v1/statuses/post', { headers: { 'Cache-Control': 'no-cache' } });
    expect(importFetchedStatuses).toHaveBeenCalledWith([post]);
    expect(dispatch).toHaveBeenCalledWith({ type: 'TEST_IMPORT_STATUSES', statuses: [post] });
  });

  it('refreshes the status even when a download fails and reports attachments still unknown', async () => {
    const fetch = vi.fn().mockRejectedValueOnce(new Error('network')).mockResolvedValueOnce({ type: 'opaqueredirect' });
    vi.stubGlobal('fetch', fetch);
    const post = { id: 'post', media_attachments: [{ id: '1', type: 'unknown', url: '/media_proxy/1/original' }, { id: '2', type: 'image', url: '/media/2.png' }] };
    get.mockResolvedValue({ data: post });

    expect(await retryStatusMedia({ statusId: 'post', mediaIds: ['1', '2'] })(vi.fn(), () => null)).toEqual(['2']);
    expect(fetch).toHaveBeenCalledWith('/media_proxy/1/small', proxyOptions);
    expect(fetch).toHaveBeenCalledWith('/media_proxy/2/small', proxyOptions);
    expect(importFetchedStatuses).toHaveBeenCalledWith([post]);
  });

  it('reports expired images as failed when the proxy fails or the refreshed attachment is still uncached', async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce({ ok: false, status: 404 })
      .mockResolvedValueOnce({ type: 'opaqueredirect' })
      .mockResolvedValueOnce({ type: 'opaqueredirect' });
    vi.stubGlobal('fetch', fetch);
    const post = { id: 'post', media_attachments: [
      { id: '1', type: 'image', url: '/media/1.png' },
      { id: '2', type: 'image', url: '/media_proxy/2/original' },
      { id: '3', type: 'image', url: '/media/3.png' },
    ] };
    get.mockResolvedValue({ data: post });

    expect(await retryStatusMedia({ statusId: 'post', mediaIds: ['1', '2', '3'] })(vi.fn(), () => null)).toEqual(['3']);
    expect(importFetchedStatuses).toHaveBeenCalledWith([post]);
  });
});
