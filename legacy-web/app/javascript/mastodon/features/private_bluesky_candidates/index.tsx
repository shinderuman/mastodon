import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import { FormattedMessage, defineMessages, useIntl } from 'react-intl';

import { useLocation } from 'react-router-dom';

import { Helmet } from '@unhead/react/helmet';

import { showAlertForError } from 'mastodon/actions/alerts';
import {
  fetchPrivateBlueskyPosts,
  PRIVATE_BLUESKY_SOURCES_UPDATE,
} from 'mastodon/actions/private_bluesky';
import api from 'mastodon/api';
import { Column } from 'mastodon/components/column';
import type { ColumnRef } from 'mastodon/components/column';
import { ColumnHeader } from 'mastodon/components/column_header';
import { RelativeTimestamp } from 'mastodon/components/relative_timestamp';
import { me, privateBlueskyFeed, tagDiscovery } from 'mastodon/initial_state';
import type { privateBlueskySources } from 'mastodon/initial_state';
import { useAppDispatch } from 'mastodon/store';

import type {
  DeckReviewProvider,
  DeckReviewTab,
} from '../ui/util/deck_context';
import { PrivateBlueskyConfiguration } from '../ui/components/private_bluesky_settings';
import { TagDiscoveryConfiguration } from '../ui/components/tag_discovery_settings';
import { getOurtImages } from '../ui/util/ourt_ai';

import { FollowBotRecords, HiddenBlueskyPosts } from './feed_management_records';

type State = DeckReviewTab;
type Decision = 'approve' | 'exclude' | 'defer';
type Tier = 1 | 2 | 3;
const tiers = [3, 2, 1] as const;
type Order = 'activity' | 'recent';
type View = 'detail' | 'list';

const LIST_PAGE_SIZE = 40;

interface Image {
  url: string;
  preview: string;
  description: string;
}

interface CandidatePost {
  uri: string;
  url?: string;
  published_at: string;
  images: Image[];
  ourt_image_id?: string | null;
}

type SamplePhase =
  | 'queued'
  | 'waiting_api'
  | 'waiting_lock'
  | 'waiting_cooldown'
  | 'waiting_page'
  | 'checking_local'
  | 'detecting_api'
  | 'fetching_profile'
  | 'fetching_posts'
  | 'complete'
  | 'failed';

interface SampleProgress {
  status: string;
  phase: SamplePhase;
  revision?: number;
  page?: number;
  attempts?: number;
  initial_images?: number | null;
  next_at?: number | null;
  updated_at?: number;
  started_at?: number;
  endpoint?: string | null;
  reason?: 'expired' | 'retry_limit' | 'rate_limit' | 'queue_error' | null;
  error?: string | null;
}

interface SampleResponse {
  status: string | null;
  progress: SampleProgress | null;
}

interface Candidate {
  id: string;
  review_tier: Tier | null;
  sample_status?: string | null;
  sample_progress?: SampleProgress | null;
  did?: string;
  profile_url?: string;
  handle: string;
  display_name: string;
  avatar_url: string | null;
  description: string;
  image_count: number;
  last_post_at: string | null;
  posts: CandidatePost[];
  source_host?: string;
  discovery_tag?: string | null;
  relationship?: 'following' | 'requested' | 'none';
  previously_followed?: boolean;
  muted?: boolean;
  follow_state?: string;
}

interface CandidatePage {
  counts: Record<State, number>;
  tier_counts: Record<'deferred' | 'excluded', Record<Tier, number>>;
  total: number;
  offset?: number;
  items: Candidate[];
  next_offset: number | null;
  collecting: boolean;
  background_sampling?: boolean;
}

const states: State[] = ['pending', 'deferred', 'followed', 'excluded'];
const messages = defineMessages({
  tagApproved: { id: 'deck.discovery.approved', defaultMessage: 'Approved' },
  tagApprove: {
    id: 'deck.discovery.approve',
    defaultMessage: 'Approve follow',
  },
  tagKeep: {
    id: 'deck.discovery.keep',
    defaultMessage: 'Approve existing follow',
  },
  tagImageCount: {
    id: 'deck.discovery.image_count',
    defaultMessage:
      'Matching tagged image posts found in the past 7 days: {count}',
  },
  tagLastImage: {
    id: 'deck.discovery.last_image',
    defaultMessage: 'Last matching tagged image post: {date}',
  },
  following: {
    id: 'deck.discovery.currently_following',
    defaultMessage: 'Currently following (review again)',
  },
  requested: {
    id: 'deck.discovery.currently_requested',
    defaultMessage: 'Follow request pending',
  },
  former: {
    id: 'deck.discovery.formerly_followed',
    defaultMessage: 'Previously followed, currently not following',
  },
  waiting: {
    id: 'deck.discovery.awaiting_follow',
    defaultMessage: 'Waiting to follow',
  },
  skipped: {
    id: 'deck.discovery.follow_skipped',
    defaultMessage: 'Follow skipped',
  },
  muted: {
    id: 'deck.discovery.currently_muted',
    defaultMessage: 'Muted by your account',
  },
  pending: { id: 'deck.private_bluesky.pending', defaultMessage: 'Pending' },
  deferred: { id: 'deck.private_bluesky.deferred', defaultMessage: 'Deferred' },
  followed: {
    id: 'deck.private_bluesky.followed',
    defaultMessage: 'Following',
  },
  excluded: { id: 'deck.private_bluesky.excluded', defaultMessage: 'Excluded' },
  approve: { id: 'deck.private_bluesky.approve', defaultMessage: 'Follow' },
  exclude: { id: 'deck.private_bluesky.exclude', defaultMessage: 'Exclude' },
  defer: { id: 'deck.private_bluesky.defer', defaultMessage: 'Defer' },
  restore: {
    id: 'deck.private_bluesky.restore',
    defaultMessage: 'Undo exclusion',
  },
  remove: { id: 'deck.private_bluesky.remove', defaultMessage: 'Remove' },
  imageCount: {
    id: 'deck.private_bluesky.image_count',
    defaultMessage: 'Tagged image posts in the past 7 days: {count}',
  },
  image: { id: 'deck.private_bluesky.image', defaultMessage: 'Open image' },
});

const samplePhases = defineMessages({
  queued: {
    id: 'deck.private_bluesky.sample_queued',
    defaultMessage: 'Waiting for a worker',
  },
  waiting_api: {
    id: 'deck.private_bluesky.sample_waiting_api',
    defaultMessage: 'Waiting for a Bluesky API slot',
  },
  waiting_lock: {
    id: 'deck.private_bluesky.sample_waiting_lock',
    defaultMessage: 'Waiting for another review to finish',
  },
  waiting_cooldown: {
    id: 'deck.private_bluesky.sample_waiting_cooldown',
    defaultMessage: 'Waiting for the API rate limit',
  },
  waiting_page: {
    id: 'deck.private_bluesky.sample_waiting_page',
    defaultMessage: 'Waiting for the next page',
  },
  checking_local: {
    id: 'deck.private_bluesky.sample_checking_local',
    defaultMessage: 'Checking saved images',
  },
  detecting_api: {
    id: 'deck.private_bluesky.sample_detecting_api',
    defaultMessage: 'Detecting the server API',
  },
  fetching_profile: {
    id: 'deck.private_bluesky.sample_fetching_profile',
    defaultMessage: 'Fetching the account profile',
  },
  fetching_posts: {
    id: 'deck.private_bluesky.sample_fetching_posts',
    defaultMessage: 'Fetching posts',
  },
  complete: {
    id: 'deck.private_bluesky.sample_complete',
    defaultMessage: 'Additional retrieval complete',
  },
  failed: {
    id: 'deck.private_bluesky.sample_failed',
    defaultMessage: 'Image retrieval failed',
  },
});

const sampleReasons = defineMessages({
  expired: {
    id: 'deck.private_bluesky.sample_expired',
    defaultMessage: 'The job stopped updating before its deadline',
  },
  retry_limit: {
    id: 'deck.private_bluesky.sample_retry_limit',
    defaultMessage: 'The retry limit was reached',
  },
  rate_limit: {
    id: 'deck.private_bluesky.sample_rate_limit',
    defaultMessage: 'The API rate limit persisted after the maximum retries',
  },
  queue_error: {
    id: 'deck.private_bluesky.sample_queue_error',
    defaultMessage: 'The job could not be queued',
  },
});

const profileUrl = (candidate: Candidate) =>
  candidate.profile_url ?? `https://bsky.app/profile/${candidate.did ?? ''}`;
const postUrl = (candidate: Candidate, post: CandidatePost) =>
  post.url ??
  `${profileUrl(candidate)}/post/${encodeURIComponent(post.uri.split('/').pop() ?? '')}`;

// Keep the link evidence in the API response; resolve its images through the
// same browser-side proxy and cache as the normal OurtAI gallery.
function useOurtReviewPosts(
  candidateKey: string | undefined,
  posts: CandidatePost[] | undefined,
) {
  const entry = useMemo(
    () => ({
      key: candidateKey,
      images: new Map<string, Image[]>(),
      urls: [] as string[],
    }),
    [candidateKey],
  );
  const [resolved, setResolved] = useState<{
    entry: typeof entry;
    images: Map<string, Image[]>;
  }>();

  // Keep already resolved images alive when another page arrives. Release them
  // when leaving the candidate instead of recreating every image on each poll.
  useEffect(
    () => () => {
      entry.urls.forEach((url) => {
        URL.revokeObjectURL(url);
      });
      entry.urls.length = 0;
      entry.images.clear();
    },
    [entry],
  );

  useEffect(() => {
    if (!posts) return;
    const controller = new AbortController();
    const isDisposed = () => controller.signal.aborted;
    const resolve = async () => {
      for (const post of posts) {
        if (isDisposed()) return;
        if (
          !post.ourt_image_id ||
          post.images.length ||
          entry.images.has(post.ourt_image_id)
        )
          continue;
        const images = await getOurtImages(post.ourt_image_id).catch(() => []);
        if (isDisposed()) return;
        const results = images.map(({ blob }) => {
          const url = URL.createObjectURL(blob);
          entry.urls.push(url);
          return { url, preview: url, description: '' };
        });
        entry.images.set(post.ourt_image_id, results);
        setResolved({ entry, images: new Map(entry.images) });
      }
    };
    void resolve();
    return () => {
      controller.abort();
    };
  }, [entry, posts]);

  const images = resolved?.entry === entry ? resolved.images : undefined;
  const loaded = new Map<string, Image[]>();
  const resolvedPosts = (posts ?? []).map((post) => {
    const result =
      post.ourt_image_id && !post.images.length
        ? images?.get(post.ourt_image_id)
        : undefined;
    if (result) loaded.set(post.uri, result);
    return { ...post, images: result ?? post.images };
  });
  return { posts: resolvedPosts, loaded };
}

interface CandidateLocation {
  id: string;
  state: State;
  offset: number;
}

interface ReviewPosition {
  offset: number;
  candidateId?: string;
}

function readReviewValue(key: string): unknown {
  try {
    const value = localStorage.getItem(key);
    return value === null ? undefined : (JSON.parse(value) as unknown);
  } catch {
    return undefined;
  }
}

function writeReviewValue(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // The review still works when browser storage is unavailable.
  }
}

function savedReviewTier(key: string, tab: State): Tier | undefined {
  if (tab !== 'deferred' && tab !== 'excluded') return undefined;
  const tier = readReviewValue(`${key}:tier:${tab}`);
  return tiers.find((value) => value === tier);
}

function reviewPositionKey(
  key: string,
  tab: State,
  tier: Tier | undefined,
  order: Order,
) {
  return `${key}:position:${tab}:${tier ?? 'all'}:${order}`;
}

function savedReviewPosition(
  key: string,
  tab: State,
  tier: Tier | undefined,
  order: Order,
): ReviewPosition {
  const saved = readReviewValue(reviewPositionKey(key, tab, tier, order));
  if (!saved || typeof saved !== 'object') return { offset: 0 };
  const offset = 'offset' in saved ? saved.offset : undefined;
  const candidateId = 'candidateId' in saved ? saved.candidateId : undefined;
  return {
    offset:
      typeof offset === 'number' && Number.isSafeInteger(offset) && offset >= 0
        ? offset
        : 0,
    candidateId: typeof candidateId === 'string' ? candidateId : undefined,
  };
}

const ReviewPositionInput: React.FC<{
  position: number;
  total: number;
  disabled: boolean;
  onJump: (position: number) => void;
}> = ({ position, total, disabled, onJump }) => {
  const intl = useIntl();
  const [draft, setDraft] = useState(String(position));
  const handleChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      setDraft(event.currentTarget.value);
    },
    [],
  );
  const handleFocus = useCallback((event: React.FocusEvent<HTMLInputElement>) => {
    event.currentTarget.select();
  }, []);
  const commit = useCallback(() => {
    const normalized = draft.trim().normalize('NFKC');
    const number = /^\d+$/.test(normalized) ? Number(normalized) : NaN;
    if (!Number.isSafeInteger(number) || total === 0) {
      setDraft(String(position));
      return;
    }
    const next = Math.min(total, Math.max(1, number));
    setDraft(String(next));
    if (next !== position) onJump(next);
  }, [draft, onJump, position, total]);
  const handleKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLInputElement>) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        event.stopPropagation();
        event.currentTarget.blur();
      } else if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        setDraft(String(position));
      }
    },
    [position],
  );

  return (
    <input
      className='private-bluesky-review__position'
      type='text'
      inputMode='numeric'
      size={Math.max(3, String(total).length)}
      value={draft}
      disabled={disabled || total === 0}
      aria-label={intl.formatMessage({
        id: 'deck.private_bluesky.review_position',
        defaultMessage: 'Review position',
      })}
      onFocus={handleFocus}
      onChange={handleChange}
      onBlur={commit}
      onKeyDown={handleKeyDown}
    />
  );
};

const CandidateReview: React.FC<{
  columnUuid?: string;
  initialTab?: State;
  initialCandidate?: CandidateLocation;
}> = ({ columnUuid, initialTab, initialCandidate }) => {
  const intl = useIntl();
  const dispatch = useAppDispatch();
  const body = useRef<HTMLDivElement>(null);
  const tagReview = !!columnUuid;
  const authorized = tagReview ? tagDiscovery : privateBlueskyFeed;
  const endpoint = columnUuid
    ? `/api/web/tag_discovery/${encodeURIComponent(columnUuid)}/candidates`
    : '/api/web/private_bluesky/candidates';
  const { search } = useLocation();
  const storageKey = `mastodon:feed-review:${me ?? 'owner'}:${endpoint}`;
  const batchReview = !initialCandidate;
  const [tab, setTab] = useState<State>(() => {
    const requested = new URLSearchParams(search).get('state');
    const saved = readReviewValue(`${storageKey}:tab`);
    return (
      initialCandidate?.state ??
      initialTab ??
      states.find((state) => state === requested) ??
      states.find((state) => state === saved) ??
      'pending'
    );
  });
  const [view, setView] = useState<View>('detail');
  const [tier, setTier] = useState<Tier | undefined>(() =>
    batchReview ? savedReviewTier(storageKey, tab) : undefined,
  );
  const [order, setOrder] = useState<Order>(() =>
    batchReview && readReviewValue(`${storageKey}:order`) === 'recent'
      ? 'recent'
      : 'activity',
  );
  const [position, setPosition] = useState<ReviewPosition>(() =>
    initialCandidate
      ? { offset: initialCandidate.offset, candidateId: initialCandidate.id }
      : savedReviewPosition(storageKey, tab, tier, order),
  );
  const [revision, setRevision] = useState(0);
  const [data, setData] = useState<CandidatePage>();
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [preview, setPreview] = useState<{
    post: CandidatePost;
    index: number;
  }>();
  const tierTab = tab === 'deferred' || tab === 'excluded';
  const detailView = view === 'detail';
  const pageSize = detailView ? 1 : LIST_PAGE_SIZE;
  const offset = data?.offset ?? position.offset;
  const candidate = detailView ? data?.items[0] : undefined;
  const reviewPosts = useOurtReviewPosts(
    candidate ? `${endpoint}/${candidate.id}` : undefined,
    candidate?.posts,
  );
  const sampleCount = reviewPosts.posts.reduce(
    (count, post) => count + post.images.length,
    0,
  );
  const ourtPosts = (candidate?.posts ?? []).filter(
    (post) => post.ourt_image_id && !post.images.length,
  );
  const ourtLoaded = ourtPosts.filter((post) =>
    reviewPosts.loaded.has(post.uri),
  ).length;
  const ourtFailed = ourtPosts.filter(
    (post) => reviewPosts.loaded.get(post.uri)?.length === 0,
  ).length;
  const waitingForOurt = ourtLoaded < ourtPosts.length;
  const sampleCandidateId = candidate?.id;
  const sampleStatus = candidate?.sample_status;
  const sampleProgress = candidate?.sample_progress;
  const sampleRevision = sampleProgress?.revision ?? 0;
  const sampleStartedAt = sampleProgress?.started_at;
  const watchBackgroundSamples =
    !tagReview && !!data?.background_sampling && sampleCount < 5;

  const [manualSampleId, setManualSampleId] = useState<string>();
  const [samplePollErrorId, setSamplePollErrorId] = useState<string>();
  const sampleRequesting =
    manualSampleId === sampleCandidateId && !!sampleCandidateId;
  const samplePollError =
    samplePollErrorId === sampleCandidateId && !!sampleCandidateId;

  const applySampleStatus = useCallback(
    (id: string, response: SampleResponse) => {
      setData((current) =>
        current?.items[0]?.id === id
          ? {
              ...current,
              items: current.items.map((item) =>
                item.id === id
                  ? {
                      ...item,
                      sample_status: response.status,
                      sample_progress: response.progress,
                    }
                  : item,
              ),
            }
          : current,
      );
    },
    [],
  );

  const requestSamples = useCallback(
    async (
      id: string,
      manual: boolean,
      initialImages: number,
      signal?: AbortSignal,
    ) => {
      let response: SampleResponse;
      try {
        const { data: result } = await api().post<SampleResponse>(
          `${endpoint}/${encodeURIComponent(id)}/samples`,
          { manual, initial_images: initialImages },
          { signal, timeout: 30_000 },
        );
        response = result;
      } catch (requestError) {
        if (signal?.aborted) return;
        if (manual) dispatch(showAlertForError(requestError));
        response = {
          status: 'failed',
          progress: {
            status: 'failed',
            phase: 'failed',
            reason: 'queue_error',
          },
        };
      }
      if (signal?.aborted) return;
      applySampleStatus(id, response);
    },
    [applySampleStatus, dispatch, endpoint],
  );

  useEffect(() => {
    if (
      !tagReview ||
      !sampleCandidateId ||
      loading ||
      sampleCount >= 5 ||
      waitingForOurt ||
      sampleStatus
    )
      return;
    const controller = new AbortController();
    void requestSamples(
      sampleCandidateId,
      false,
      sampleCount,
      controller.signal,
    );
    return () => {
      controller.abort();
    };
  }, [
    loading,
    requestSamples,
    sampleCandidateId,
    sampleCount,
    sampleStatus,
    tagReview,
    waitingForOurt,
  ]);

  const handleManualSamples = useCallback(() => {
    if (!sampleCandidateId || sampleRequesting || sampleStatus === 'pending')
      return;
    setManualSampleId(sampleCandidateId);
    setSamplePollErrorId(undefined);
    void requestSamples(sampleCandidateId, true, sampleCount).finally(() => {
      setManualSampleId((current) =>
        current === sampleCandidateId ? undefined : current,
      );
    });
  }, [
    requestSamples,
    sampleCandidateId,
    sampleCount,
    sampleRequesting,
    sampleStatus,
  ]);

  useEffect(() => {
    if (
      !sampleCandidateId ||
      (sampleStatus !== 'pending' && !watchBackgroundSamples) ||
      loading
    )
      return;
    const controller = new AbortController();
    let timer: number | undefined;
    const isDisposed = () => controller.signal.aborted;

    let seenRevision = sampleRevision;
    let seenStartedAt = sampleStartedAt;
    const interval = sampleStatus === 'pending' ? 5000 : 15_000;
    const poll = async () => {
      if (isDisposed()) return;
      try {
        const { data: response } = await api().get<SampleResponse>(
          `${endpoint}/${encodeURIComponent(sampleCandidateId)}/samples`,
          { signal: controller.signal, timeout: 15_000 },
        );
        if (isDisposed()) return;
        const revision = response.progress?.revision ?? 0;
        if (
          revision !== seenRevision ||
          response.progress?.started_at !== seenStartedAt ||
          (sampleStatus === 'pending' && response.status !== 'pending')
        ) {
          // Fetch the full gallery only when a page has been saved or the job
          // finishes. Do not reset the scroll position or the open image.
          const { data: page } = await api().get<CandidatePage>(endpoint, {
            params: {
              state: tab,
              tier,
              order,
              offset,
              limit: 1,
              candidate_id: sampleCandidateId,
              include_posts: true,
            },
            signal: controller.signal,
            timeout: 30_000,
          });
          if (isDisposed()) return;
          if (page.items[0]?.id === sampleCandidateId) {
            setData((current) =>
              current?.items[0]?.id === sampleCandidateId ? page : current,
            );
            seenRevision = page.items[0].sample_progress?.revision ?? revision;
            seenStartedAt = page.items[0].sample_progress?.started_at;
          }
        } else {
          applySampleStatus(sampleCandidateId, response);
        }
        setSamplePollErrorId((current) =>
          current === sampleCandidateId ? undefined : current,
        );
      } catch {
        if (!isDisposed()) setSamplePollErrorId(sampleCandidateId);
      } finally {
        if (!isDisposed())
          timer = window.setTimeout(() => {
            void poll();
          }, interval);
      }
    };
    timer = window.setTimeout(() => {
      void poll();
    }, interval);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [
    applySampleStatus,
    endpoint,
    loading,
    offset,
    order,
    sampleCandidateId,
    sampleRevision,
    sampleStartedAt,
    sampleStatus,
    tab,
    tier,
    watchBackgroundSamples,
  ]);

  useEffect(() => {
    if (!authorized) return;
    const controller = new AbortController();
    setLoading(true);
    setError(false);
    setPreview(undefined);
    const positionKey = reviewPositionKey(storageKey, tab, tier, order);
    if (batchReview) {
      writeReviewValue(`${storageKey}:tab`, tab);
      writeReviewValue(`${storageKey}:order`, order);
      if (tab === 'deferred' || tab === 'excluded')
        writeReviewValue(`${storageKey}:tier:${tab}`, tier ?? null);
    }
    const fetchPage = async () => {
      try {
        const { data: page } = await api().get<CandidatePage>(endpoint, {
          params: {
            state: tab,
            tier,
            order,
            offset: position.offset,
            limit: pageSize,
            include_posts: detailView,
            ...(batchReview
              ? { resume_id: position.candidateId }
              : {
                  candidate_id: position.candidateId,
                  ...(tagReview && { resume_id: position.candidateId }),
                }),
          },
          signal: controller.signal,
        });
        if (!controller.signal.aborted) {
          setData(page);
          if (batchReview)
            writeReviewValue(positionKey, {
              offset: page.offset ?? position.offset,
              candidateId: page.items[0]?.id,
            });
          body.current?.scrollTo({ top: 0 });
        }
      } catch (requestError) {
        if (!controller.signal.aborted) {
          setError(true);
          dispatch(showAlertForError(requestError));
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    };
    void fetchPage();
    return () => {
      controller.abort();
    };
  }, [
    authorized,
    batchReview,
    detailView,
    dispatch,
    endpoint,
    order,
    pageSize,
    position,
    revision,
    storageKey,
    tab,
    tagReview,
    tier,
  ]);

  useEffect(() => {
    if (
      tab !== 'pending' ||
      loading ||
      data?.items.length ||
      !(data?.collecting || data?.background_sampling)
    )
      return;
    const timer = window.setTimeout(() => {
      setRevision((value) => value + 1);
    }, 30_000);
    return () => {
      window.clearTimeout(timer);
    };
  }, [data, loading, tab]);

  const navigate = useCallback(
    (next: ReviewPosition) => {
      if (batchReview)
        writeReviewValue(reviewPositionKey(storageKey, tab, tier, order), next);
      setPosition(next);
      setData(undefined);
      setPreview(undefined);
    },
    [batchReview, order, storageKey, tab, tier],
  );

  const handleTab = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      const selected = event.currentTarget.value as State;
      if (selected === tab && detailView) return;
      const nextTier = batchReview
        ? savedReviewTier(storageKey, selected)
        : undefined;
      setTab(selected);
      setTier(nextTier);
      setView('detail');
      setPosition(
        batchReview
          ? savedReviewPosition(storageKey, selected, nextTier, order)
          : { offset: 0 },
      );
      setPreview(undefined);
      setData(undefined);
    },
    [batchReview, detailView, order, storageKey, tab],
  );

  const handleView = useCallback(() => {
    setView(detailView ? 'list' : 'detail');
    navigate({
      offset: detailView ? Math.floor(offset / LIST_PAGE_SIZE) * LIST_PAGE_SIZE : offset,
    });
  }, [detailView, navigate, offset]);

  const openCandidate = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      setView('detail');
      navigate({
        offset: offset + Number(event.currentTarget.value),
        candidateId: event.currentTarget.dataset.id,
      });
    },
    [navigate, offset],
  );

  const handleTier = useCallback(
    (event: React.ChangeEvent<HTMLSelectElement>) => {
      const nextTier = event.target.value ? (Number(event.target.value) as Tier) : undefined;
      setTier(nextTier);
      setPosition(
        batchReview
          ? savedReviewPosition(storageKey, tab, nextTier, order)
          : { offset: 0 },
      );
      setData(undefined);
      setPreview(undefined);
    },
    [batchReview, order, storageKey, tab],
  );

  const handleOrder = useCallback(
    (event: React.ChangeEvent<HTMLSelectElement>) => {
      const nextOrder = event.target.value as Order;
      setOrder(nextOrder);
      setPosition(
        batchReview
          ? savedReviewPosition(storageKey, tab, tier, nextOrder)
          : { offset: 0 },
      );
      setData(undefined);
      setPreview(undefined);
    },
    [batchReview, storageKey, tab, tier],
  );

  const reviewDecision = useCallback(
    async (id: string | undefined, decision: Decision, decisionTier?: Tier) => {
      if (!id || busy || loading) return;
      setBusy(true);
      try {
        const { data: result } = await api().post<{
          sources?: typeof privateBlueskySources;
        }>(`${endpoint}/${encodeURIComponent(id)}/${decision}`, {
          tier: decisionTier,
        });
        if (
          !tagReview &&
          result.sources &&
          (decision === 'approve' || tab === 'followed')
        ) {
          dispatch({
            type: PRIVATE_BLUESKY_SOURCES_UPDATE,
            sources: result.sources,
          });
          void dispatch(fetchPrivateBlueskyPosts());
        }
        const destination =
          decision === 'approve'
            ? 'followed'
            : decision === 'exclude'
              ? 'excluded'
              : 'deferred';
        const stays = destination === tab && (!tier || tier === decisionTier);
        const remaining = (data?.total ?? 0) - (stays ? 0 : 1);
        const lastOffset =
          Math.floor(Math.max(0, remaining - 1) / pageSize) * pageSize;
        // Deferring again moves the item to the back of that tier.
        const next =
          stays && detailView && decision !== 'defer' ? offset + 1 : offset;
        navigate({ offset: Math.min(next, lastOffset) });
        setRevision((value) => value + 1);
      } catch (requestError) {
        dispatch(showAlertForError(requestError));
      } finally {
        setBusy(false);
      }
    },
    [
      busy,
      data,
      detailView,
      dispatch,
      endpoint,
      loading,
      navigate,
      offset,
      pageSize,
      tab,
      tagReview,
      tier,
    ],
  );
  const handleDecision = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      void reviewDecision(
        event.currentTarget.dataset.id,
        event.currentTarget.value as Decision,
        event.currentTarget.dataset.tier
          ? (Number(event.currentTarget.dataset.tier) as Tier)
          : undefined,
      );
    },
    [reviewDecision],
  );

  const handlePreview = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      const post = reviewPosts.posts[Number(event.currentTarget.value)];
      if (post)
        setPreview({
          post,
          index: Number(event.currentTarget.dataset.imageIndex ?? 0),
        });
    },
    [reviewPosts.posts],
  );

  const closePreview = useCallback(() => {
    setPreview(undefined);
  }, []);
  const movePreview = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      const direction = Number(event.currentTarget.value);
      setPreview(
        (current) =>
          current && { ...current, index: current.index + direction },
      );
    },
    [],
  );
  const reload = useCallback(() => {
    setRevision((value) => value + 1);
  }, []);
  const nextPage = useCallback(() => {
    if (data?.next_offset != null) navigate({ offset: data.next_offset });
  }, [data, navigate]);
  const previousPage = useCallback(() => {
    navigate({ offset: Math.max(0, offset - pageSize) });
  }, [navigate, offset, pageSize]);
  const jumpToPosition = useCallback(
    (number: number) => {
      navigate({ offset: number - 1 });
    },
    [navigate],
  );
  const previewImage = preview?.post.images[preview.index];
  const relationshipLabel = (item: Candidate) => {
    if (item.relationship === 'following')
      return intl.formatMessage(messages.following);
    if (item.relationship === 'requested')
      return intl.formatMessage(messages.requested);
    if (tab === 'followed' && item.follow_state === 'pending')
      return intl.formatMessage(messages.waiting);
    if (tab === 'followed' && item.follow_state === 'skipped')
      return intl.formatMessage(messages.skipped);
    if (item.previously_followed) return intl.formatMessage(messages.former);
    return '';
  };

  return (
    <div className='feed-management__review-content'>
      <div ref={body} className='scrollable private-bluesky-review__body'>
        {authorized && (
          <>
            <div className='deck-settings-tabs'>
              {states.map((state) => (
                <button
                  type='button'
                  key={state}
                  value={state}
                  aria-pressed={tab === state}
                  disabled={busy}
                  onClick={handleTab}
                >
                  {intl.formatMessage(
                    tagReview && state === 'followed'
                      ? messages.tagApproved
                      : messages[state],
                  )}
                  {data && (
                    <span className='private-bluesky-review__count'>
                      {intl.formatNumber(data.counts[state])}
                    </span>
                  )}
                </button>
              ))}
            </div>
            <div className='private-bluesky-review__toolbar private-bluesky-review__toolbar--review'>
              {data?.collecting && !candidate && (
                <span>
                  <FormattedMessage
                    id='deck.private_bluesky.collecting'
                    defaultMessage='Collecting the past 7 days; counts are provisional'
                  />
                </span>
              )}
              {tab !== 'deferred' && (
                <label>
                  <FormattedMessage
                    id='deck.private_bluesky.order'
                    defaultMessage='Order'
                  />
                  <select value={order} onChange={handleOrder} disabled={busy}>
                    <option value='activity'>
                      <FormattedMessage
                        id='deck.private_bluesky.order_activity'
                        defaultMessage='Most image posts first'
                      />
                    </option>
                    <option value='recent'>
                      <FormattedMessage
                        id='deck.private_bluesky.order_recent'
                        defaultMessage='Most recent first'
                      />
                    </option>
                  </select>
                </label>
              )}
              {tierTab && (
                <label>
                  Tier
                  <select
                    value={tier ?? ''}
                    onChange={handleTier}
                    disabled={busy}
                  >
                    <option value=''>
                      <FormattedMessage
                        id='deck.private_bluesky.all_tiers'
                        defaultMessage='All tiers'
                      />
                    </option>
                    {tiers.map((value) => (
                      <option key={value} value={value}>
                        Tier {value} ({data?.tier_counts[tab][value] ?? 0})
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <div className='private-bluesky-review__navigation'>
                <button
                  type='button'
                  className='text-btn'
                  disabled={busy || loading || offset === 0}
                  aria-label={intl.formatMessage({
                    id: 'lightbox.previous',
                    defaultMessage: 'Previous',
                  })}
                  onClick={previousPage}
                >
                  ‹
                </button>
                <span>
                  <ReviewPositionInput
                    key={data?.items.length ? offset + 1 : 0}
                    position={data?.items.length ? offset + 1 : 0}
                    total={data?.total ?? 0}
                    disabled={busy || loading}
                    onJump={jumpToPosition}
                  />
                  {!detailView && data && data.items.length > 1 && (
                    <>–{intl.formatNumber(offset + data.items.length)}</>
                  )}
                  {' / '}
                  {intl.formatNumber(data?.total ?? 0)}
                </span>
                <button
                  type='button'
                  className='text-btn'
                  disabled={busy || loading || data?.next_offset == null}
                  aria-label={intl.formatMessage({
                    id: 'lightbox.next',
                    defaultMessage: 'Next',
                  })}
                  onClick={nextPage}
                >
                  ›
                </button>
              </div>
              <button
                type='button'
                className='button button-secondary private-bluesky-review__view'
                disabled={busy || loading}
                onClick={handleView}
              >
                {detailView ? (
                  <FormattedMessage
                    id='deck.private_bluesky.list_view'
                    defaultMessage='List view'
                  />
                ) : (
                  <FormattedMessage
                    id='deck.private_bluesky.detail_view'
                    defaultMessage='Individual view'
                  />
                )}
              </button>
            </div>
            {loading && (
              <div className='empty-column-indicator'>
                <FormattedMessage
                  id='loading_indicator.label'
                  defaultMessage='Loading…'
                />
              </div>
            )}
            {!loading && error && (
              <button type='button' className='button' onClick={reload}>
                <FormattedMessage id='refresh' defaultMessage='Refresh' />
              </button>
            )}
            {!loading && !error && candidate && (
              <div className='private-bluesky-review__candidate'>
                <div className='private-bluesky-review__profile'>
                  <div className='private-bluesky-review__actions'>
                    <button
                      type='button'
                      className='button private-bluesky-review__approve'
                      data-id={candidate.id}
                      value='approve'
                      aria-pressed={tab === 'followed'}
                      disabled={busy}
                      onClick={handleDecision}
                    >
                      {intl.formatMessage(
                        tagReview ? messages.tagApprove : messages.approve,
                      )}
                    </button>
                    {tiers.map((value) => (
                      <Fragment key={value}>
                        <button
                          type='button'
                          className='button button-secondary'
                          data-id={candidate.id}
                          data-tier={value}
                          value='exclude'
                          aria-pressed={
                            tab === 'excluded' &&
                            (candidate.review_tier ?? 1) === value
                          }
                          onClick={handleDecision}
                          disabled={busy}
                        >
                          {intl.formatMessage(messages.exclude)} Tier{value}
                        </button>
                        <button
                          type='button'
                          className='button button-secondary'
                          data-id={candidate.id}
                          data-tier={value}
                          value='defer'
                          aria-pressed={
                            tab === 'deferred' &&
                            (candidate.review_tier ?? 3) === value
                          }
                          onClick={handleDecision}
                          disabled={busy}
                        >
                          {intl.formatMessage(messages.defer)} Tier{value}
                        </button>
                      </Fragment>
                    ))}
                  </div>
                  <button
                    type='button'
                    className='button button-secondary private-bluesky-review__sample-action'
                    disabled={
                      busy || sampleRequesting || sampleStatus === 'pending'
                    }
                    onClick={handleManualSamples}
                  >
                    {sampleRequesting || sampleStatus === 'pending' ? (
                      <FormattedMessage
                        id='deck.private_bluesky.sample_loading'
                        defaultMessage='Fetching more images'
                      />
                    ) : (
                      <FormattedMessage
                        id='deck.private_bluesky.sample_manual'
                        defaultMessage='Fetch more images'
                      />
                    )}
                  </button>
                  <div
                    className='private-bluesky-review__sample-progress'
                    role='status'
                    aria-live='polite'
                  >
                    <span>
                      <FormattedMessage
                        id='deck.private_bluesky.sample_count'
                        defaultMessage='Review images: {count}'
                        values={{ count: sampleCount }}
                      />
                      {sampleProgress?.initial_images != null && (
                        <>
                          {' · '}
                          <FormattedMessage
                            id='deck.private_bluesky.sample_added'
                            defaultMessage='Added {count}'
                            values={{
                              count: Math.max(
                                0,
                                sampleCount - sampleProgress.initial_images,
                              ),
                            }}
                          />
                        </>
                      )}
                    </span>
                    {sampleProgress && (
                      <>
                        <strong>
                          {intl.formatMessage(
                            samplePhases[sampleProgress.phase],
                          )}
                        </strong>
                        {sampleStatus === 'pending' &&
                          sampleProgress.page != null && (
                            <span>
                              <FormattedMessage
                                id='deck.private_bluesky.sample_page'
                                defaultMessage='Page {page} of up to 3'
                                values={{ page: sampleProgress.page }}
                              />
                            </span>
                          )}
                        {sampleStatus === 'pending' &&
                          !!sampleProgress.attempts && (
                            <span>
                              <FormattedMessage
                                id='deck.private_bluesky.sample_retry'
                                defaultMessage='Retry {attempts} / 8'
                                values={{ attempts: sampleProgress.attempts }}
                              />
                            </span>
                          )}
                        {sampleStatus === 'pending' &&
                          sampleProgress.next_at != null && (
                            <span>
                              {intl.formatMessage(
                                sampleProgress.phase === 'waiting_api'
                                  ? {
                                      id: 'deck.private_bluesky.sample_earliest',
                                      defaultMessage:
                                        'Earliest retrieval: {time}',
                                    }
                                  : {
                                      id: 'deck.private_bluesky.sample_next',
                                      defaultMessage: 'Next attempt: {time}',
                                    },
                                {
                                  time: intl.formatTime(
                                    sampleProgress.next_at * 1000,
                                    {
                                      hour: '2-digit',
                                      minute: '2-digit',
                                      second: '2-digit',
                                    },
                                  ),
                                },
                              )}
                            </span>
                          )}
                        {sampleStatus === 'pending' &&
                          sampleProgress.updated_at != null && (
                            <span>
                              <FormattedMessage
                                id='deck.private_bluesky.sample_updated'
                                defaultMessage='Last update: {time}'
                                values={{
                                  time: intl.formatTime(
                                    sampleProgress.updated_at * 1000,
                                    {
                                      hour: '2-digit',
                                      minute: '2-digit',
                                      second: '2-digit',
                                    },
                                  ),
                                }}
                              />
                            </span>
                          )}
                        {sampleStatus === 'pending' &&
                          sampleProgress.endpoint && (
                            <span>{sampleProgress.endpoint}</span>
                          )}
                        {sampleProgress.reason && (
                          <span>
                            {intl.formatMessage(
                              sampleReasons[sampleProgress.reason],
                            )}
                          </span>
                        )}
                        {sampleProgress.error &&
                          (sampleStatus === 'failed' ||
                            sampleProgress.phase === 'waiting_cooldown') && (
                            <span className='private-bluesky-review__sample-error'>
                              {sampleProgress.error}
                            </span>
                          )}
                      </>
                    )}
                    {samplePollError && (
                      <span>
                        <FormattedMessage
                          id='deck.private_bluesky.sample_poll_error'
                          defaultMessage='Unable to check retrieval status; retrying'
                        />
                      </span>
                    )}
                    {waitingForOurt && (
                      <span>
                        <FormattedMessage
                          id='deck.private_bluesky.sample_ourt_progress'
                          defaultMessage='Loading OurtAI images: {loaded} / {total} posts'
                          values={{
                            loaded: ourtLoaded,
                            total: ourtPosts.length,
                          }}
                        />
                      </span>
                    )}
                    {ourtFailed > 0 && (
                      <span>
                        <FormattedMessage
                          id='deck.private_bluesky.sample_ourt_failed'
                          defaultMessage='OurtAI image retrieval failed: {count} posts'
                          values={{ count: ourtFailed }}
                        />
                      </span>
                    )}
                    {sampleCount < 5 && sampleStatus === 'complete' && (
                      <span>
                        <FormattedMessage
                          id='deck.private_bluesky.sample_shortage'
                          defaultMessage='Fewer than 5 images available'
                        />
                      </span>
                    )}
                  </div>
                  {data?.collecting && (
                    <p className='private-bluesky-review__last'>
                      <FormattedMessage
                        id='deck.private_bluesky.collecting'
                        defaultMessage='Collecting the past 7 days; counts are provisional'
                      />
                    </p>
                  )}
                  <a
                    className='private-bluesky-review__account'
                    href={profileUrl(candidate)}
                    target='_blank'
                    rel='noopener noreferrer'
                  >
                    {candidate.avatar_url && (
                      <img
                        src={candidate.avatar_url}
                        alt=''
                        width='46'
                        height='46'
                      />
                    )}
                    <span>
                      <strong>
                        {candidate.display_name || candidate.handle}
                      </strong>
                      <small>@{candidate.handle}</small>
                    </span>
                  </a>
                  {candidate.description && (
                    <p className='private-bluesky-review__description'>
                      {candidate.description}
                    </p>
                  )}
                  <span className='private-bluesky-review__tag'>
                    {tagReview
                      ? candidate.source_host
                      : candidate.discovery_tag
                        ? `#${candidate.discovery_tag}`
                        : 'Bluesky'}
                  </span>
                  {tagReview && relationshipLabel(candidate) && (
                    <p className='private-bluesky-review__activity'>
                      {relationshipLabel(candidate)}
                    </p>
                  )}
                  {tagReview && candidate.muted && (
                    <p className='private-bluesky-review__last'>
                      {intl.formatMessage(messages.muted)}
                    </p>
                  )}
                  <p className='private-bluesky-review__activity'>
                    {intl.formatMessage(
                      tagReview ? messages.tagImageCount : messages.imageCount,
                      {
                        count: intl.formatNumber(candidate.image_count),
                      },
                    )}
                  </p>
                  {candidate.last_post_at && (
                    <p className='private-bluesky-review__last'>
                      {intl.formatMessage(
                        tagReview
                          ? messages.tagLastImage
                          : {
                              id: 'deck.private_bluesky.last_post',
                              defaultMessage: 'Last tagged post: {date}',
                            },
                        {
                          date: (
                            <RelativeTimestamp
                              timestamp={candidate.last_post_at}
                            />
                          ),
                        },
                      )}
                    </p>
                  )}
                </div>
                <div className='private-bluesky-review__works'>
                  {preview && previewImage ? (
                    <div className='private-bluesky-review__preview'>
                      <img
                        src={previewImage.url}
                        alt={previewImage.description}
                      />
                      <div className='private-bluesky-review__preview-controls'>
                        <button
                          type='button'
                          className='text-btn'
                          value='-1'
                          onClick={movePreview}
                          disabled={preview.index === 0}
                        >
                          ‹
                        </button>
                        <span>
                          {preview.index + 1} / {preview.post.images.length}
                        </span>
                        <button
                          type='button'
                          className='text-btn'
                          value='1'
                          onClick={movePreview}
                          disabled={
                            preview.index + 1 === preview.post.images.length
                          }
                        >
                          ›
                        </button>
                        <a
                          href={postUrl(candidate, preview.post)}
                          target='_blank'
                          rel='noopener noreferrer'
                        >
                          <FormattedMessage
                            id='deck.private_bluesky.original_post'
                            defaultMessage='Original post'
                          />
                        </a>
                        <button
                          type='button'
                          className='text-btn'
                          onClick={closePreview}
                        >
                          <FormattedMessage
                            id='column_back_button.label'
                            defaultMessage='Back'
                          />
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className='private-bluesky-review__gallery'>
                      {reviewPosts.posts.flatMap((post, index) => {
                        const date = intl.formatDate(post.published_at, {
                          month: 'numeric',
                          day: 'numeric',
                          hour: '2-digit',
                          minute: '2-digit',
                        });
                        if (post.images.length)
                          return post.images.map((image, imageIndex) => (
                            <div
                              className='private-bluesky-review__post'
                              key={`${post.uri}-${imageIndex}`}
                            >
                              <button
                                type='button'
                                value={index}
                                data-image-index={imageIndex}
                                onClick={handlePreview}
                                aria-label={intl.formatMessage(messages.image)}
                              >
                                <img
                                  src={image.preview}
                                  alt={image.description}
                                  loading='lazy'
                                />
                              </button>
                              <a
                                href={postUrl(candidate, post)}
                                target='_blank'
                                rel='noopener noreferrer'
                              >
                                {date}
                                {post.images.length > 1 &&
                                  ` (${imageIndex + 1}/${post.images.length})`}
                              </a>
                            </div>
                          ));
                        if (!post.ourt_image_id) return [];
                        return [
                          <div
                            className='private-bluesky-review__post'
                            key={post.uri}
                          >
                            <a
                              className='private-bluesky-review__ourt-link'
                              href={`https://ourt-ai.work/image/${post.ourt_image_id}`}
                              target='_blank'
                              rel='noopener noreferrer'
                            >
                              {reviewPosts.loaded.has(post.uri) ? (
                                <FormattedMessage
                                  id='deck.discovery.ourt_open'
                                  defaultMessage='Open artwork on OurtAI'
                                />
                              ) : (
                                <FormattedMessage
                                  id='loading_indicator.label'
                                  defaultMessage='Loading…'
                                />
                              )}
                            </a>
                            <a
                              href={postUrl(candidate, post)}
                              target='_blank'
                              rel='noopener noreferrer'
                            >
                              {date}
                            </a>
                          </div>,
                        ];
                      })}
                      {!reviewPosts.posts.some(
                        (post) => post.images.length > 0 || post.ourt_image_id,
                      ) && (
                        <div className='empty-column-indicator'>
                          <FormattedMessage
                            id='deck.private_bluesky.no_images'
                            defaultMessage='No tagged images available'
                          />
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            )}
            {!loading && !error && !detailView && data && (
              <div className='private-bluesky-review__list'>
                {data.items.map((item, index) => (
                  <div
                    className='private-bluesky-review__list-item'
                    key={item.id}
                  >
                    <a
                      className='private-bluesky-review__account'
                      href={profileUrl(item)}
                      target='_blank'
                      rel='noopener noreferrer'
                    >
                      {item.avatar_url && (
                        <img
                          src={item.avatar_url}
                          alt=''
                          width='40'
                          height='40'
                        />
                      )}
                      <span>
                        <strong>{item.display_name || item.handle}</strong>
                        <small>@{item.handle}</small>
                        {tagReview && relationshipLabel(item) && (
                          <small>{relationshipLabel(item)}</small>
                        )}
                      </span>
                    </a>
                    <div className='private-bluesky-review__list-actions'>
                      <small>
                        {intl.formatMessage(
                          tagReview
                            ? messages.tagImageCount
                            : messages.imageCount,
                          { count: intl.formatNumber(item.image_count) },
                        )}
                      </small>
                      <button
                        type='button'
                        className='button button-secondary'
                        value={index}
                        data-id={item.id}
                        disabled={busy}
                        onClick={openCandidate}
                      >
                        <FormattedMessage
                          id='deck.private_bluesky.detail_view'
                          defaultMessage='Individual view'
                        />
                      </button>
                      {tierTab && (
                        <small>
                          Tier{' '}
                          {item.review_tier ?? (tab === 'deferred' ? 3 : 1)}
                        </small>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
            {!loading && !error && data?.items.length === 0 && (
              <div className='empty-column-indicator'>
                <FormattedMessage
                  id='deck.private_bluesky.no_candidates'
                  defaultMessage='No accounts to review'
                />
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
};

const LocatedBlueskyReview: React.FC<{ did: string }> = ({ did }) => {
  const dispatch = useAppDispatch();
  const [location, setLocation] = useState<CandidateLocation>();
  const [error, setError] = useState(false);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const locate = async () => {
      try {
        const { data } = await api().get<CandidateLocation>(
          '/api/web/private_bluesky/candidates/locate',
          { params: { did }, signal: controller.signal },
        );
        if (!controller.signal.aborted) setLocation(data);
      } catch (requestError) {
        if (controller.signal.aborted) return;
        setError(true);
        dispatch(showAlertForError(requestError));
      }
    };
    void locate();
    return () => {
      controller.abort();
    };
  }, [did, dispatch, revision]);

  const retry = useCallback(() => {
    setError(false);
    setRevision((value) => value + 1);
  }, []);

  if (location) return <CandidateReview initialCandidate={location} />;

  return (
    <div className='empty-column-indicator'>
      {error ? (
        <button
          type='button'
          className='button button-secondary'
          onClick={retry}
        >
          <FormattedMessage id='deck.discovery.retry' defaultMessage='Retry' />
        </button>
      ) : (
        <FormattedMessage
          id='loading_indicator.label'
          defaultMessage='Loading…'
        />
      )}
    </div>
  );
};

type ManagementSection = 'review' | 'history' | 'exclusions' | 'hidden' | 'settings';

interface DiscoveryConfiguration {
  column_uuid: string;
  tag: string | null;
  follow_account: string;
}

const PrivateBlueskyCandidates: React.FC<{
  multiColumn?: boolean;
  params?: { columnUuid?: string };
  initialTab?: State;
  initialSection?: 'settings';
  initialProvider?: DeckReviewProvider;
  initialCandidateDid?: string;
  initialFollowCandidate?: { id: string; state: State };
  onClose?: () => void;
}> = ({
  multiColumn,
  params,
  initialTab,
  initialSection,
  initialProvider,
  initialCandidateDid,
  initialFollowCandidate,
  onClose,
}) => {
  const intl = useIntl();
  const dispatch = useAppDispatch();
  const column = useRef<ColumnRef>(null);
  const { search } = useLocation();
  const requestedColumn =
    params?.columnUuid ??
    new URLSearchParams(search).get('column_uuid') ??
    undefined;
  const [provider, setProvider] = useState<DeckReviewProvider>(
    initialProvider ?? (params?.columnUuid ? 'follow' : 'bluesky'),
  );
  const requestedDid =
    initialCandidateDid ??
    (!multiColumn ? new URLSearchParams(search).get('did') ?? undefined : undefined);
  const [candidateDid, setCandidateDid] = useState(requestedDid);
  const [followCandidate, setFollowCandidate] = useState(initialFollowCandidate);
  const requestedSettings =
    initialSection === 'settings' ||
    new URLSearchParams(search).get('section') === 'settings';
  const [section, setSection] = useState<ManagementSection>(
    requestedSettings ? 'settings' : 'review',
  );
  const [reviewTab, setReviewTab] = useState<State | undefined>(initialTab);
  const [configurations, setConfigurations] = useState<
    DiscoveryConfiguration[]
  >([]);
  const [columnUuid, setColumnUuid] = useState(requestedColumn);
  const [loading, setLoading] = useState(tagDiscovery);
  const [configError, setConfigError] = useState(false);
  const [configRevision, setConfigRevision] = useState(0);
  const heading = intl.formatMessage({
    id: 'deck.management.title',
    defaultMessage: 'Feed management',
  });

  useEffect(() => {
    if (!multiColumn) return;
    const frame = requestAnimationFrame(() => {
      column.current?.node?.scrollIntoView({
        block: 'nearest',
        inline: 'start',
      });
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [multiColumn]);

  useEffect(() => {
    if (!tagDiscovery) return;
    const controller = new AbortController();
    setLoading(true);
    setConfigError(false);
    const load = async () => {
      try {
        const { data } = await api().get<{ items: DiscoveryConfiguration[] }>(
          '/api/web/tag_discovery',
          { signal: controller.signal },
        );
        if (controller.signal.aborted) return;
        setConfigurations(data.items);
        setColumnUuid(
          (current) =>
            data.items.find((item) => item.column_uuid === current)
              ?.column_uuid ??
            (requestedSettings && current === requestedColumn
              ? current
              : undefined) ??
            data.items.find((item) => item.tag?.toLowerCase() === 'stabilityai')
              ?.column_uuid ??
            data.items[0]?.column_uuid ?? requestedColumn,
        );
      } catch (error) {
        if (controller.signal.aborted) return;
        setConfigError(true);
        dispatch(showAlertForError(error));
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    };
    void load();
    return () => {
      controller.abort();
    };
  }, [configRevision, dispatch, requestedColumn, requestedSettings]);

  useEffect(() => {
    setCandidateDid(requestedDid);
    if (requestedDid) {
      setProvider('bluesky');
      setSection('review');
    }
  }, [requestedDid]);

  const changeProvider = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      setProvider(event.currentTarget.value as DeckReviewProvider);
      setCandidateDid(undefined);
      setFollowCandidate(undefined);
      setSection('review');
      setReviewTab(undefined);
    },
    [],
  );
  const changeSection = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      setCandidateDid(undefined);
      setFollowCandidate(undefined);
      setSection(event.currentTarget.value as ManagementSection);
    },
    [],
  );
  const changeConfiguration = useCallback(
    (event: React.ChangeEvent<HTMLSelectElement>) => {
      setColumnUuid(event.target.value);
      setFollowCandidate(undefined);
      setReviewTab(undefined);
    },
    [],
  );
  const retryConfigurations = useCallback(() => {
    setConfigRevision((value) => value + 1);
  }, []);
  const follow = provider === 'follow';
  const authorized = follow ? tagDiscovery : privateBlueskyFeed;
  const selectedConfigSaved = configurations.some((config) => config.column_uuid === columnUuid);

  return (
    <Column
      ref={column}
      className='private-bluesky-review feed-management'
      label={heading}
      bindToDocument={!multiColumn}
    >
      <ColumnHeader
        title={heading}
        showBackButton
        multiColumn={multiColumn}
        onClose={onClose}
      />
      <div
        className='feed-management__providers'
        role='group'
        aria-label={heading}
      >
        {privateBlueskyFeed && (
          <button
            type='button'
            value='bluesky'
            aria-label='Bluesky'
            aria-pressed={!follow}
            onClick={changeProvider}
          >
            <strong>Bluesky</strong>
            <small>
              <FormattedMessage
                id='deck.management.registered_accounts'
                defaultMessage='Registered accounts'
              />
            </small>
          </button>
        )}
        {tagDiscovery && (
          <button
            type='button'
            value='follow'
            aria-label='Follow Bot'
            aria-pressed={follow}
            onClick={changeProvider}
          >
            <strong>Follow Bot</strong>
            <small>Fediverse</small>
          </button>
        )}
      </div>
      {authorized && (
        <>
          {follow &&
            (configurations.length > 1 ||
              (columnUuid && !selectedConfigSaved && configurations.length > 0)) && (
            <div className='feed-management__configuration'>
              <label>
                <FormattedMessage
                  id='deck.management.configuration'
                  defaultMessage='Follow Bot configuration'
                />{' '}
                <select value={columnUuid ?? ''} onChange={changeConfiguration}>
                  {columnUuid && !selectedConfigSaved && (
                    <option value={columnUuid}>
                      <FormattedMessage
                        id='deck.management.unsaved_configuration'
                        defaultMessage='New configuration'
                      />
                    </option>
                  )}
                  {configurations.map((config) => (
                    <option key={config.column_uuid} value={config.column_uuid}>
                      {config.tag ? `#${config.tag} · ` : ''}@
                      {config.follow_account}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          )}
          <div
            className='deck-settings-tabs feed-management__sections'
            role='group'
            aria-label={heading}
          >
            <button
              type='button'
              value='review'
              aria-pressed={section === 'review'}
              onClick={changeSection}
            >
              <FormattedMessage
                id='deck.management.review'
                defaultMessage='Follow review'
              />
            </button>
            {follow ? (
              <>
                <button
                  type='button'
                  value='history'
                  aria-pressed={section === 'history'}
                  onClick={changeSection}
                >
                  <FormattedMessage
                    id='deck.discovery.history'
                    defaultMessage='Follow history'
                  />
                </button>
                <button
                  type='button'
                  value='exclusions'
                  aria-pressed={section === 'exclusions'}
                  onClick={changeSection}
                >
                  <FormattedMessage
                    id='deck.discovery.exclusions'
                    defaultMessage='Excluded accounts'
                  />
                </button>
              </>
            ) : (
              <button
                type='button'
                value='hidden'
                aria-pressed={section === 'hidden'}
                onClick={changeSection}
              >
                <FormattedMessage
                  id='deck.private_bluesky.hidden_posts'
                  defaultMessage='Hidden Bluesky posts'
                />
              </button>
            )}
            <button
              type='button'
              value='settings'
              aria-pressed={section === 'settings'}
              onClick={changeSection}
            >
              <FormattedMessage
                id='deck.management.patrol_settings'
                defaultMessage='Patrol settings'
              />
            </button>
          </div>
          {follow && loading ? (
            <div className='empty-column-indicator'>
              <FormattedMessage
                id='loading_indicator.label'
                defaultMessage='Loading…'
              />
            </div>
          ) : follow && configError ? (
            <div className='empty-column-indicator'>
              <button
                type='button'
                className='button button-secondary'
                onClick={retryConfigurations}
              >
                <FormattedMessage
                  id='deck.discovery.retry'
                  defaultMessage='Retry'
                />
              </button>
            </div>
          ) : follow && columnUuid && section === 'settings' ? (
            <div className='scrollable feed-management__records'>
              <div className='feed-management__configuration-form'>
                <TagDiscoveryConfiguration
                  key={columnUuid}
                  columnUuid={columnUuid}
                  onSaved={retryConfigurations}
                />
              </div>
            </div>
          ) : follow && (!columnUuid || !selectedConfigSaved) ? (
            <div className='empty-column-indicator'>
              <FormattedMessage
                id='deck.management.no_configuration'
                defaultMessage='Open patrol settings from a hashtag column to configure Follow Bot.'
              />
            </div>
          ) : section === 'review' && !follow && candidateDid ? (
            <LocatedBlueskyReview key={candidateDid} did={candidateDid} />
          ) : section === 'review' ? (
            <CandidateReview
              key={follow ? `${columnUuid}:${followCandidate?.id ?? 'batch'}` : 'bluesky'}
              columnUuid={follow ? columnUuid : undefined}
              initialTab={reviewTab}
              initialCandidate={
                follow && followCandidate
                  ? { ...followCandidate, offset: 0 }
                  : undefined
              }
            />
          ) : follow &&
            columnUuid &&
            (section === 'history' || section === 'exclusions') ? (
            <FollowBotRecords
              key={`${columnUuid}:${section}`}
              columnUuid={columnUuid}
              view={section}
            />
          ) : !follow && section === 'hidden' ? (
            <HiddenBlueskyPosts />
          ) : !follow && section === 'settings' ? (
            <div className='scrollable feed-management__records'>
              <div className='feed-management__configuration-form'>
                <PrivateBlueskyConfiguration />
              </div>
            </div>
          ) : null}
        </>
      )}
      <Helmet>
        <title>{heading}</title>
        <meta name='robots' content='noindex' />
      </Helmet>
    </Column>
  );
};

// The route bundle loads the page through its default export.
// eslint-disable-next-line import/no-default-export
export default PrivateBlueskyCandidates;
