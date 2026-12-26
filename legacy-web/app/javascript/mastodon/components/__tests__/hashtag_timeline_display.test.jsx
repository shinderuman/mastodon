import { createRef } from 'react';

import { IntlProvider } from 'react-intl';

import { act, render } from '@testing-library/react';
import { fromJS } from 'immutable';

import { ExpandedHashtagTimelineContext } from '../../hashtag_timeline';

import MediaGallery from '../media_gallery';
import IntersectionObserverArticle from '../scrollable_list/intersection_observer_article';

test('the expanded hashtag shows sensitive images on the first render', () => {
  const media = fromJS([
    { id: '1', type: 'image', preview_url: '/preview-1.png', url: '/image-1.png' },
    { id: '2', type: 'image', preview_url: '/preview-2.png', url: '/image-2.png' },
  ]);
  const gallery = <MediaGallery media={media} height={200} onOpenMedia={vi.fn()} sensitive visible={false} />;

  const { container, rerender } = render(
    <IntlProvider locale='en'>
      <ExpandedHashtagTimelineContext.Provider value>
        {gallery}
      </ExpandedHashtagTimelineContext.Provider>
    </IntlProvider>,
  );

  const galleryElement = container.querySelector('.media-gallery');
  expect(galleryElement.style.display).toBe('block');
  expect(galleryElement.querySelectorAll('img')).toHaveLength(2);
  expect(galleryElement.querySelector('.media-gallery__actions__pill')).not.toBeNull();

  rerender(
    <IntlProvider locale='en'>
      <ExpandedHashtagTimelineContext.Provider value={false}>
        {gallery}
      </ExpandedHashtagTimelineContext.Provider>
    </IntlProvider>,
  );

  expect(galleryElement.style.display).toBe('');
  expect(galleryElement.querySelectorAll('img')).toHaveLength(0);
});

test('the expanded hashtag skips idle hiding but can still use a cached article height', () => {
  const ref = createRef();
  const observer = { observe: vi.fn(), unobserve: vi.fn() };

  const { getByText, rerender } = render(
    <ExpandedHashtagTimelineContext.Provider value>
      <IntersectionObserverArticle ref={ref} id='1' intersectionObserverWrapper={observer}>
        <span>Post</span>
      </IntersectionObserverArticle>
    </ExpandedHashtagTimelineContext.Provider>,
  );

  act(() => ref.current.setState({ isIntersecting: false, isHidden: true }));
  expect(getByText('Post').hidden).toBe(false);

  rerender(
    <ExpandedHashtagTimelineContext.Provider value>
      <IntersectionObserverArticle ref={ref} id='1' cachedHeight={100} intersectionObserverWrapper={observer}>
        <span>Post</span>
      </IntersectionObserverArticle>
    </ExpandedHashtagTimelineContext.Provider>,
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
