import { useCallback, useState } from 'react';

import { FormattedMessage } from 'react-intl';

import { retryStatusMedia } from 'mastodon/actions/statuses_typed';
import { useAppDispatch } from 'mastodon/store';

export const MediaRetryButton: React.FC<{
  statusId: string;
  mediaIds: string[];
}> = ({ statusId, mediaIds }) => {
  const dispatch = useAppDispatch();
  const [state, setState] = useState<'idle' | 'retrying' | 'failed'>('idle');

  const retry = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      event.preventDefault();
      event.stopPropagation();
      setState('retrying');
      void dispatch(retryStatusMedia({ statusId, mediaIds }))
        .then((success) => {
          setState(success ? 'idle' : 'failed');
        })
        .catch(() => {
          setState('failed');
        });
    },
    [dispatch, mediaIds, statusId],
  );

  return (
    <button
      type='button'
      className='media-gallery__actions__pill media-gallery__retry'
      onClick={retry}
      disabled={state === 'retrying'}
      aria-live='polite'
    >
      {state === 'retrying' ? (
        <FormattedMessage
          id='status.media.retrying'
          defaultMessage='Downloading…'
        />
      ) : state === 'failed' ? (
        <FormattedMessage
          id='status.media.retry_failed'
          defaultMessage='Download failed · Retry'
        />
      ) : (
        <FormattedMessage
          id='status.media.retry'
          defaultMessage='Download again'
        />
      )}
    </button>
  );
};
