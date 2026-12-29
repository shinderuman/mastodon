import { createAction } from '@reduxjs/toolkit';

import api from 'mastodon/api';
import { apiGetContext, apiSetQuotePolicy } from 'mastodon/api/statuses';
import type { ApiStatusJSON } from 'mastodon/api_types/statuses';
import {
  privateBlueskyNumericId,
  privateBlueskyPostId,
} from 'mastodon/features/ui/util/private_bluesky';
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
    { dispatch, getState },
  ) => {
    if (privateBlueskyPostId(statusId)) {
      const { data } = await api().post<{
        status: ApiStatusJSON;
        succeeded: string[];
      }>(
        `/api/web/private_bluesky/posts/${privateBlueskyNumericId(statusId)}/retry_media`,
        { media_ids: mediaIds },
      );
      dispatch(importFetchedStatuses([data.status]));
      return data.succeeded;
    }

    // The existing media proxy downloads uncached attachments before sending
    // its redirect. Avoid following that redirect and downloading the image
    // into JavaScript; the gallery will request the newly cached preview.
    const privateColumnId = getState()?.statuses.getIn([
      statusId,
      'private_tag_column_uuid',
    ]) as string | undefined;
    const privatePath = privateColumnId
      ? `/api/web/tag_timelines/${encodeURIComponent(privateColumnId)}`
      : undefined;
    const proxyPath = privatePath ? `${privatePath}/media` : '/media_proxy';
    const statusPath = privatePath
      ? `${privatePath}/statuses`
      : '/api/v1/statuses';
    // A missing video is queued by the proxy and completed in the media
    // worker. Only poll responses that explicitly report pending work.
    const downloads: PromiseSettledResult<Response>[] = [];
    let pending = mediaIds.map((_, index) => index);
    for (let attempt = 0; pending.length && attempt < 7; attempt++) {
      if (attempt > 0)
        await new Promise((resolve) => setTimeout(resolve, 5000));
      const next: number[] = [];
      // Several attachments may have expired together. Limit each wave of
      // proxy requests so a retry cannot occupy all the web workers.
      for (let offset = 0; offset < pending.length; offset += 2) {
        const batch = pending.slice(offset, offset + 2);
        const results = await Promise.allSettled(
          batch.map((index) =>
            fetch(
              `${proxyPath}/${encodeURIComponent(mediaIds[index] ?? '')}/small`,
              {
                cache: 'no-store',
                credentials: 'same-origin',
                redirect: 'manual',
              },
            ),
          ),
        );
        batch.forEach((index, position) => {
          const result = results[position];
          if (!result) return;
          downloads[index] = result;
          if (
            result.status === 'fulfilled' &&
            result.value.status === 503 &&
            result.value.headers?.get('X-Media-Download-Pending') === 'true'
          )
            next.push(index);
        });
      }
      pending = next;
    }

    const { data } = await api().get<ApiStatusJSON>(
      `${statusPath}/${encodeURIComponent(statusId)}`,
      {
        headers: { 'Cache-Control': 'no-cache' },
      },
    );
    dispatch(importFetchedStatuses([data]));

    return mediaIds.filter((id, index) => {
      const download = downloads[index];
      const attachment = data.media_attachments.find(
        (media) => media.id === id,
      );
      if (
        download?.status !== 'fulfilled' ||
        !attachment?.url ||
        attachment.type === 'unknown'
      ) {
        return false;
      }

      // An expired attachment keeps its original type even after a failed
      // fetch. A redirect to the proxy in the refreshed status means the
      // attachment is still uncached.
      return (
        download.value.ok ||
        (download.value.type === 'opaqueredirect' &&
          !new URL(attachment.url, window.location.href).pathname.startsWith(
            `${proxyPath}/`,
          ))
      );
    });
  },
);
