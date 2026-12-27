import { createAction } from '@reduxjs/toolkit';

import api from 'mastodon/api';
import { apiGetContext, apiSetQuotePolicy } from 'mastodon/api/statuses';
import type { ApiStatusJSON } from 'mastodon/api_types/statuses';
import {
  createAppThunk,
  createDataLoadingThunk,
} from 'mastodon/store/typed_functions';

import type { ApiQuotePolicy } from '../api_types/quotes';

import { importFetchedStatuses } from './importer';

export const fetchContext = createDataLoadingThunk(
  'status/context',
  ({ statusId }: { statusId: string; prefetchOnly?: boolean }) =>
    apiGetContext(statusId),
  ({ context, refresh }, { dispatch, actionArg: { prefetchOnly = false } }) => {
    const statuses = context.ancestors.concat(context.descendants);

    dispatch(importFetchedStatuses(statuses));

    return {
      context,
      refresh,
      prefetchOnly,
    };
  },
);

export const completeContextRefresh = createAction<{ statusId: string }>(
  'status/context/complete',
);

export const showPendingReplies = createAction<{ statusId: string }>(
  'status/context/showPendingReplies',
);

export const clearPendingReplies = createAction<{ statusId: string }>(
  'status/context/clearPendingReplies',
);

export const setStatusQuotePolicy = createDataLoadingThunk(
  'status/setQuotePolicy',
  ({ statusId, policy }: { statusId: string; policy: ApiQuotePolicy }) => {
    return apiSetQuotePolicy(statusId, policy);
  },
);

export const retryStatusMedia = createAppThunk(
  async (
    { statusId, mediaIds }: { statusId: string; mediaIds: string[] },
    { dispatch },
  ) => {
    // The existing media proxy downloads uncached attachments before sending
    // its redirect. Avoid following that redirect and downloading the image
    // into JavaScript; the gallery will request the newly cached preview.
    await Promise.allSettled(
      mediaIds.map((id) =>
        fetch(`/media_proxy/${encodeURIComponent(id)}/small`, {
          cache: 'no-store',
          credentials: 'same-origin',
          redirect: 'manual',
        }),
      ),
    );

    const { data } = await api().get<ApiStatusJSON>(
      `/api/v1/statuses/${encodeURIComponent(statusId)}`,
      {
        headers: { 'Cache-Control': 'no-cache' },
      },
    );
    dispatch(importFetchedStatuses([data]));

    return !data.media_attachments.some(
      (attachment) =>
        mediaIds.includes(attachment.id) && attachment.type === 'unknown',
    );
  },
);
