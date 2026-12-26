import { createRef } from 'react';

import { IntlProvider } from 'react-intl';

import { act, render } from '@testing-library/react';
import { fromJS } from 'immutable';

import { DeckPostDisplayContext } from '../../features/ui/util/deck_post_display';

import MediaGallery from '../media_gallery';
import IntersectionObserverArticle from '../scrollable_list/intersection_observer_article';

test('the configured native display rules show sensitive images on the first render', () => {
  const media = fromJS([
    { id: '1', type: 'image', preview_url: '/preview-1.png', url: '/image-1.png' },
    { id: '2', type: 'image', preview_url: '/preview-2.png', url: '/image-2.png' },
  ]);
  const gallery = <MediaGallery media={media} height={200} onOpenMedia={vi.fn()} sensitive visible={false} />;

  const { container, rerender } = render(
    <IntlProvider locale='en'>
      <DeckPostDisplayContext.Provider value={{ showGallery: true, stackImages: true }}>
        {gallery}
      </DeckPostDisplayContext.Provider>
    </IntlProvider>,
  );

  const galleryElement = container.querySelector('.media-gallery');
  expect(galleryElement.style.display).toBe('block');
  expect(galleryElement.querySelectorAll('img')).toHaveLength(2);
  expect(galleryElement.querySelector('.media-gallery__actions__pill')).not.toBeNull();

  rerender(
    <IntlProvider locale='en'>
      <DeckPostDisplayContext.Provider value={{}}>
        {gallery}
      </DeckPostDisplayContext.Provider>
    </IntlProvider>,
  );

  expect(galleryElement.style.display).toBe('');
  expect(galleryElement.querySelectorAll('img')).toHaveLength(0);
});

test('the keep-rendered rule skips idle hiding but can still use a cached article height', () => {
  const ref = createRef();
  const observer = { observe: vi.fn(), unobserve: vi.fn() };

  const { getByText, rerender } = render(
    <DeckPostDisplayContext.Provider value={{ keepPostsRendered: true }}>
      <IntersectionObserverArticle ref={ref} id='1' intersectionObserverWrapper={observer}>
        <span>Post</span>
      </IntersectionObserverArticle>
    </DeckPostDisplayContext.Provider>,
  );

  act(() => ref.current.setState({ isIntersecting: false, isHidden: true }));
  expect(getByText('Post').hidden).toBe(false);

  rerender(
    <DeckPostDisplayContext.Provider value={{ keepPostsRendered: true }}>
      <IntersectionObserverArticle ref={ref} id='1' cachedHeight={100} intersectionObserverWrapper={observer}>
        <span>Post</span>
      </IntersectionObserverArticle>
    </DeckPostDisplayContext.Provider>,
  );

  expect(getByText('Post').hidden).toBe(true);
});

test('per-post media rules hide gallery controls and badges without changing other galleries', () => {
  const media = fromJS([{ id: '1', type: 'image', preview_url: '/preview.png', url: '/image.png', description: 'Alt text' }]);
  const gallery = <MediaGallery media={media} height={200} onOpenMedia={vi.fn()} visible hideButton hideBadges />;
  const { container, rerender } = render(<IntlProvider locale='en'>{gallery}</IntlProvider>);
  expect(container.querySelector('.media-gallery__actions__pill')).toBeNull();
  expect(container.querySelector('.media-gallery__alt__label')).toBeNull();
  expect(container.querySelector('img').getAttribute('alt')).toBe('Alt text');
  rerender(<IntlProvider locale='en'><MediaGallery media={media} height={200} onOpenMedia={vi.fn()} visible /></IntlProvider>);
  expect(container.querySelector('.media-gallery__actions__pill')).not.toBeNull();
  expect(container.querySelector('.media-gallery__alt__label')).not.toBeNull();
});
