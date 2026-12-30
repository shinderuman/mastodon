import { useCallback, useState } from 'react';

import { FormattedMessage } from 'react-intl';

import { showAlertForError } from 'mastodon/actions/alerts';
import { setPrivateBlueskyPostHidden } from 'mastodon/actions/private_bluesky';
import api from 'mastodon/api';
import { useAppDispatch } from 'mastodon/store';

interface HiddenPost {
  id: string;
  url: string;
  text: string;
  handle: string;
}

interface HiddenPage {
  items: HiddenPost[];
  next_id: string | null;
}

export const PrivateBlueskyHiddenSettings: React.FC = () => {
  const dispatch = useAppDispatch();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [page, setPage] = useState<HiddenPage>({ items: [], next_id: null });

  const load = useCallback(
    async (before?: string) => {
      setBusy(true);
      try {
        const { data } = await api().get<HiddenPage>(
          '/api/web/private_bluesky/hidden',
          {
            params: before ? { before_id: before } : undefined,
          },
        );
        setPage((current) =>
          before ? { ...data, items: [...current.items, ...data.items] } : data,
        );
      } catch (error) {
        dispatch(showAlertForError(error));
      } finally {
        setBusy(false);
      }
    },
    [dispatch],
  );

  const toggle = useCallback(() => {
    setOpen(!open);
    if (!open) void load();
  }, [load, open]);

  const loadMore = useCallback(() => {
    if (page.next_id) void load(page.next_id);
  }, [load, page.next_id]);

  const restore = useCallback(
    async (id: string) => {
      setBusy(true);
      try {
        if (await dispatch(setPrivateBlueskyPostHidden(id, false))) {
          setPage((current) => ({
            ...current,
            items: current.items.filter((post) => post.id !== id),
          }));
        }
      } finally {
        setBusy(false);
      }
    },
    [dispatch],
  );
  const handleRestore = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      void restore(event.currentTarget.value);
    },
    [restore],
  );

  return (
    <section className='deck-discovery-management'>
      <button
        type='button'
        className='text-btn'
        aria-expanded={open}
        onClick={toggle}
        disabled={busy}
      >
        <FormattedMessage
          id='deck.private_bluesky.hidden_posts'
          defaultMessage='Hidden Bluesky posts'
        />
      </button>
      {open && (
        <>
          {page.items.map((post) => (
            <div className='deck-private-bluesky-source' key={post.id}>
              <a href={post.url} target='_blank' rel='noopener noreferrer'>
                <strong>@{post.handle}</strong>
                <br />
                {post.text}
              </a>
              <button
                type='button'
                className='text-btn'
                value={post.id}
                onClick={handleRestore}
                disabled={busy}
              >
                <FormattedMessage
                  id='deck.private_bluesky.unhide_post'
                  defaultMessage='Show this Bluesky post'
                />
              </button>
            </div>
          ))}
          {!busy && page.items.length === 0 && (
            <FormattedMessage
              id='deck.private_bluesky.no_hidden_posts'
              defaultMessage='No hidden posts'
            />
          )}
          {page.next_id && (
            <button
              type='button'
              className='text-btn'
              onClick={loadMore}
              disabled={busy}
            >
              <FormattedMessage
                id='status.load_more'
                defaultMessage='Load more'
              />
            </button>
          )}
        </>
      )}
    </section>
  );
};
