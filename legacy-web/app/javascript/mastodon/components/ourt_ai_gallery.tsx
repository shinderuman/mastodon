import { useEffect, useState } from 'react';

import {
  getOurtImages,
  ourtImageHref,
} from 'mastodon/features/ui/util/ourt_ai';

interface GalleryImage {
  id: string;
  url: string;
}

export const OurtAIGallery: React.FC<{
  imageId: string;
  fallback?: React.ReactNode;
}> = ({ imageId, fallback }) => {
  const [state, setState] = useState<{ id: string; images: GalleryImage[] }>();

  useEffect(() => {
    let disposed = false;
    const urls: string[] = [];
    void getOurtImages(imageId)
      .then((images) => {
        if (disposed) return;
        const thumbnails = images.map(({ id, blob }) => {
          const url = URL.createObjectURL(blob);
          urls.push(url);
          return { id, url };
        });
        setState({ id: imageId, images: thumbnails });
      })
      .catch(() => {
        if (!disposed) setState({ id: imageId, images: [] });
      });
    return () => {
      disposed = true;
      urls.forEach((url) => {
        URL.revokeObjectURL(url);
      });
    };
  }, [imageId]);

  if (state?.id !== imageId || state.images.length === 0)
    return fallback ?? null;
  return (
    <div
      className={`media-gallery media-gallery--layout-${state.images.length} media-gallery--ourt-ai`}
    >
      {state.images.map(({ id, url }, index) => (
        <div
          className='media-gallery__item media-gallery__item--tall'
          key={`${id}:${index}`}
        >
          <a
            className='media-gallery__item-thumbnail'
            href={ourtImageHref(id)}
            target='_blank'
            rel='noopener noreferrer'
          >
            <img src={url} alt='' />
          </a>
        </div>
      ))}
    </div>
  );
};
