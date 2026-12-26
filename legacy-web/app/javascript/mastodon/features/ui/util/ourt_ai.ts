import { openDB } from 'idb';
import type { DBSchema, IDBPDatabase } from 'idb';

const expiration = 7 * 24 * 60 * 60 * 1000;
const validId = /^[\w-]+$/;

interface ImageCache extends DBSchema {
  images: {
    key: string;
    value: { id: string; data: unknown; timestamp: number };
  };
}

let database: Promise<IDBPDatabase<ImageCache> | undefined> | undefined;

async function openCache() {
  database ??= openDB<ImageCache>('ImageCacheDB', 1, {
    upgrade(db) {
      if (!db.objectStoreNames.contains('images'))
        db.createObjectStore('images', { keyPath: 'id' });
    },
  })
    .then(async (db) => {
      const transaction = db.transaction('images', 'readwrite');
      let cursor = await transaction.store.openCursor();
      while (cursor) {
        if (Date.now() - cursor.value.timestamp > expiration)
          await cursor.delete();
        cursor = await cursor.continue();
      }
      await transaction.done;
      return db;
    })
    .catch(() => undefined);
  return database;
}

interface OurtMetadata {
  detail: { id: string | number }[];
}

function isMetadata(data: unknown): data is OurtMetadata {
  return (
    !!data &&
    typeof data === 'object' &&
    'detail' in data &&
    Array.isArray(data.detail) &&
    data.detail.every(
      (item: unknown) =>
        !!item &&
        typeof item === 'object' &&
        'id' in item &&
        (typeof item.id === 'string' || typeof item.id === 'number') &&
        validId.test(String(item.id)),
    )
  );
}

interface OurtImage {
  id: string;
  blob: Blob;
}

async function readThrough<T>(
  key: string,
  isValid: (data: unknown) => data is T,
  load: () => Promise<T>,
): Promise<T> {
  const db = await openCache();
  try {
    const cached = await db?.get('images', key);
    if (
      cached &&
      Date.now() - cached.timestamp <= expiration &&
      isValid(cached.data)
    )
      return cached.data;
  } catch {
    // Image display still works if IndexedDB is unavailable.
  }
  const data = await load();
  try {
    await db?.put('images', { id: key, data, timestamp: Date.now() });
  } catch {
    // A full or unavailable cache must not prevent displaying the image.
  }
  return data;
}

const inFlight = new Map<string, Promise<OurtImage[]>>();

export const ourtImageHref = (id: string) =>
  `https://img.ourt-ai.work/post/t/${id}_m.webp`;

async function loadImages(id: string): Promise<OurtImage[]> {
  if (!validId.test(id)) return [];
  const metadata = await readThrough(id, isMetadata, async () => {
    const response = await fetch(`/proxy/api/v1/image/info/${id}`);
    if (!response.ok) throw new Error(`OurtAI metadata: ${response.status}`);
    const data: unknown = await response.json();
    if (!isMetadata(data)) throw new Error('Invalid OurtAI image metadata');
    return data;
  });

  const results = await Promise.allSettled(
    metadata.detail.map(async (detail) => {
      const imageId = String(detail.id);
      const url = new URL(
        `/proxy_image/post/t/${imageId}_m.webp`,
        window.location.origin,
      ).href;
      const blob = await readThrough(
        url,
        (data): data is Blob => data instanceof Blob,
        async () => {
          const response = await fetch(url);
          if (!response.ok) throw new Error(`OurtAI image: ${response.status}`);
          const image = await response.blob();
          if (!image.size) throw new Error('Empty OurtAI image');
          return image;
        },
      );
      return { id: imageId, blob };
    }),
  );

  return results.flatMap((result) =>
    result.status === 'fulfilled' ? [result.value] : [],
  );
}

export function getOurtImages(id: string) {
  const pending = inFlight.get(id);
  if (pending) return pending;
  const request = loadImages(id).finally(() => {
    inFlight.delete(id);
  });
  inFlight.set(id, request);
  return request;
}
