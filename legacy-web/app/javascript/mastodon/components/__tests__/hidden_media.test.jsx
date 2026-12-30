import { useCallback, useState } from 'react';
import { IntlProvider } from 'react-intl';

import { fireEvent, render } from '@testing-library/react';
import { List as ImmutableList, fromJS } from 'immutable';

import { DeckPostDisplayContext } from '../../features/ui/util/deck_post_display';
import { updateHiddenMediaIds } from '../../features/ui/util/hidden_media';

import MediaGallery from '../media_gallery';

const media = fromJS([
  { id: '1', type: 'image', preview_url: '/preview-1.png', url: '/image-1.png' },
  { id: '2', type: 'image', preview_url: '/preview-2.png', url: '/image-2.png' },
  { id: '3', type: 'image', preview_url: '/preview-3.png', url: '/image-3.png' },
]);
const attachmentIds = media.map(attachment => attachment.get('id'));

test('hides individual attachments, opens only visible media, and restores selected or all attachments', () => {
  const onOpenMedia = vi.fn();
  function Gallery() {
    const [hiddenMediaIds, setHiddenMediaIds] = useState(ImmutableList());
    const changeVisibility = useCallback((id, hidden) => setHiddenMediaIds(ids => updateHiddenMediaIds(ids, attachmentIds, id, hidden)), []);
    return <MediaGallery media={media} height={200} onOpenMedia={onOpenMedia} visible hideButton hiddenMediaIds={hiddenMediaIds} onChangeAttachmentVisibility={changeVisibility} />;
  }

  const { container, getByRole, queryByRole } = render(<IntlProvider locale='en'><Gallery /></IntlProvider>);
  const previews = () => Array.from(container.querySelectorAll('.media-gallery img'), image => image.getAttribute('src'));

  fireEvent.click(getByRole('button', { name: 'Hide attachment 2' }));
  expect(previews()).toEqual(['/preview-1.png', '/preview-3.png']);
  fireEvent.click(container.querySelector('img[src="/preview-3.png"]'));
  expect(onOpenMedia).toHaveBeenCalledWith(ImmutableList([media.get(0), media.get(2)]), 1, undefined);

  fireEvent.click(getByRole('button', { name: 'Hide attachment 1' }));
  expect(previews()).toEqual(['/preview-3.png']);
  expect(queryByRole('button', { name: 'Hide attachment 3' })).toBeNull();

  fireEvent.click(getByRole('button', { name: '2 attachments hidden' }));
  fireEvent.click(getByRole('button', { name: 'Show attachment 2' }));
  expect(previews()).toEqual(['/preview-2.png', '/preview-3.png']);
  fireEvent.click(getByRole('button', { name: 'Show all attachments' }));
  expect(previews()).toEqual(['/preview-1.png', '/preview-2.png', '/preview-3.png']);
  expect(queryByRole('button', { name: /attachments? hidden/ })).toBeNull();
});

test('rejects hiding the last attachment even when requests come from different views', () => {
  const hidden = ImmutableList(['1', '2']);
  expect(updateHiddenMediaIds(hidden, attachmentIds, '3', true)).toEqual(hidden);
  expect(updateHiddenMediaIds(hidden, attachmentIds, '2', false)).toEqual(ImmutableList(['1']));
});

test('shows an unavailable preview after a failed remote image and does not keep requesting it', () => {
  const failed = fromJS([{ id: 'failed', type: 'image', preview_url: '/media_proxy/42/small', url: '/media_proxy/42/original', remote_url: 'https://unresolved.example/image.png' }]);
  const { container, getByText } = render(<IntlProvider locale='en'><MediaGallery media={failed} height={200} visible /></IntlProvider>);
  const img = container.querySelector('img');
  expect(img).toBeTruthy();
  fireEvent.error(img);
  expect(container.querySelector('img')).toBeNull();
  expect(getByText('Preview not available')).toBeTruthy();
});

test('shows four visible attachments initially and expands or collapses the rest', () => {
  const attachments = fromJS(Array.from({ length: 7 }, (_, index) => ({ id: String(index + 1), type: 'image', preview_url: `/preview-${index + 1}.png`, url: `/image-${index + 1}.png` })));
  const onOpenMedia = vi.fn();
  const onStatusClick = vi.fn();
  const { container, getByRole } = render(
    <IntlProvider locale='en'>
      <div role='presentation' onClick={onStatusClick}>
        <MediaGallery media={attachments} height={200} visible onOpenMedia={onOpenMedia} hiddenMediaIds={ImmutableList(['2'])} />
      </div>
    </IntlProvider>,
  );
  const previews = () => Array.from(container.querySelectorAll('.media-gallery img'), image => image.getAttribute('src'));

  expect(previews()).toEqual(['/preview-1.png', '/preview-3.png', '/preview-4.png', '/preview-5.png']);
  const expand = getByRole('button', { name: 'Show 2 more attachments' });
  expect(expand.getAttribute('aria-expanded')).toBe('false');
  fireEvent.click(expand);
  expect(previews()).toEqual(['/preview-1.png', '/preview-3.png', '/preview-4.png', '/preview-5.png', '/preview-6.png', '/preview-7.png']);
  const collapse = getByRole('button', { name: 'Show fewer attachments' });
  expect(collapse.getAttribute('aria-expanded')).toBe('true');
  fireEvent.click(container.querySelector('img[src="/preview-7.png"]'));
  expect(onOpenMedia).toHaveBeenCalledWith(attachments.filter(attachment => attachment.get('id') !== '2'), 5, undefined);
  fireEvent.click(collapse);
  expect(previews()).toHaveLength(4);
  expect(onStatusClick).not.toHaveBeenCalled();
});

test('shows all attachments when the column setting is enabled and collapses them when disabled', () => {
  const attachments = media.concat(media.map(attachment => attachment.set('id', `extra-${attachment.get('id')}`)));
  const gallery = value => <IntlProvider locale='en'><DeckPostDisplayContext.Provider value={value}><MediaGallery media={attachments} height={200} visible /></DeckPostDisplayContext.Provider></IntlProvider>;
  const { container, queryByRole, getByRole, rerender } = render(gallery({ showAllAttachments: true }));

  expect(container.querySelectorAll('.media-gallery img')).toHaveLength(6);
  expect(queryByRole('button', { name: 'Show 2 more attachments' })).toBeNull();
  rerender(gallery({ stackImages: true }));
  expect(container.querySelectorAll('.media-gallery img')).toHaveLength(4);
  fireEvent.click(getByRole('button', { name: 'Show 2 more attachments' }));
  expect(container.querySelectorAll('.media-gallery img')).toHaveLength(6);
});
