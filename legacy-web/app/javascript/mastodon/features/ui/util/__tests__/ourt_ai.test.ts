import { Blob as NodeBlob } from 'node:buffer';

import { afterEach, expect, it, vi } from 'vitest';

import { getOurtImages } from '../ourt_ai';

afterEach(() => {
  vi.unstubAllGlobals();
});

it('shares concurrent requests and reuses the IndexedDB image and metadata cache', async () => {
  // fake-indexeddb clones values using Node's structuredClone implementation.
  vi.stubGlobal('Blob', NodeBlob);
  const image = new Blob(['image'], { type: 'image/webp' });
  const fetch = vi
    .fn()
    .mockResolvedValueOnce({
      ok: true,
      json: () => Promise.resolve({ detail: [{ id: 'cached-xyz' }] }),
    })
    .mockResolvedValueOnce({ ok: true, blob: () => Promise.resolve(image) });
  vi.stubGlobal('fetch', fetch);

  const first = getOurtImages('cache-test-id');
  expect(getOurtImages('cache-test-id')).toBe(first);
  expect(await first).toHaveLength(1);
  expect(fetch).toHaveBeenNthCalledWith(
    1,
    '/proxy/api/v1/image/info/cache-test-id',
  );
  expect(fetch).toHaveBeenNthCalledWith(
    2,
    new URL('/proxy_image/post/t/cached-xyz_m.webp', window.location.origin)
      .href,
  );
  expect(await getOurtImages('cache-test-id')).toHaveLength(1);
  expect(fetch).toHaveBeenCalledTimes(2);
});

it('keeps successful images when an individual image fetch fails', async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce({
      ok: true,
      json: () =>
        Promise.resolve({
          detail: [{ id: 'bad-image' }, { id: 'good-image' }],
        }),
    })
    .mockResolvedValueOnce({ ok: false, status: 404 })
    .mockResolvedValueOnce({
      ok: true,
      blob: () => Promise.resolve(new Blob(['ok'])),
    });
  vi.stubGlobal('fetch', fetch);
  const result = await getOurtImages('partial-test-id');
  expect(result.map(({ id }) => id)).toEqual(['good-image']);
});
