import { partitionTimelineEntries } from './deck_layout';

export type TimelineItem = string | null;
export interface TimelineEntry {
  id: TimelineItem;
  index: number;
}

export interface TimelineShuffleInput {
  key: string;
  count: number;
  items: TimelineItem[];
  classify: (id: TimelineItem) => 'gap' | 'other' | 'post';
  stableSplitKey?: string;
  restoredAssignments?: StableSplitAssignments;
}

export interface StableSplitAssignments {
  byId: Map<string, number>;
  nextLane: number;
}

export interface TimelineShuffleState extends TimelineShuffleInput {
  lanes: string[][] | null;
  nextLane: number;
  assignments?: StableSplitAssignments;
  shuffled?: boolean;
}

const sameItems = <T>(first: T[], second: T[]) =>
  first.length === second.length &&
  first.every((item, index) => item === second[index]);

const postIds = ({ items, classify }: TimelineShuffleInput) => [
  ...new Set(
    items.filter(
      (item): item is string =>
        typeof item === 'string' && classify(item) === 'post',
    ),
  ),
];

const distribute = (items: string[], count: number, start = 0) => {
  const lanes = Array.from({ length: count }, () => [] as string[]);
  items.forEach((id, index) => lanes[(start + index) % count]?.push(id));
  return lanes;
};

const splitStorageKey = (key: string) => `mastodon:deck-split:${key}`;

export function readStableSplitAssignments(
  key: string,
): StableSplitAssignments | undefined {
  try {
    const value = sessionStorage.getItem(splitStorageKey(key));
    if (!value) return undefined;
    const { byId, nextLane } = JSON.parse(value) as {
      byId: [string, number][];
      nextLane: number;
    };
    return { byId: new Map(byId), nextLane };
  } catch {
    return undefined;
  }
}

export function saveStableSplitAssignments(state: TimelineShuffleState) {
  if (!state.stableSplitKey || !state.assignments || !state.items.length)
    return;
  try {
    sessionStorage.setItem(
      splitStorageKey(state.stableSplitKey),
      JSON.stringify({
        byId: [...state.assignments.byId],
        nextLane: state.assignments.nextLane,
      }),
    );
  } catch {
    // Keep the in-memory assignments if storage is full or unavailable.
  }
}

function reconcileStableSplit(
  state: TimelineShuffleState | null,
  input: TimelineShuffleInput,
): TimelineShuffleState {
  const previous = state?.assignments ?? input.restoredAssignments;
  const byId = new Map(previous?.byId);
  let nextLane = previous?.nextLane ?? 0;
  const posts = postIds(input);
  const current = new Set(posts);
  // Remove posts that were loaded and then removed, while preserving saved
  // assignments for older pages that have not yet been reloaded.
  if (state) {
    for (const id of postIds(state)) if (!current.has(id)) byId.delete(id);
  }
  const lanes = Array.from({ length: input.count }, () => [] as string[]);
  for (const id of posts) {
    let lane = byId.get(id);
    if (lane === undefined || !lanes[lane]) {
      lane = nextLane % input.count;
      nextLane = (lane + 1) % input.count;
      byId.set(id, lane);
    }
    lanes[lane]?.push(id);
  }
  return { ...input, lanes, nextLane, assignments: { byId, nextLane } };
}

function updateAssignments(
  state: TimelineShuffleState,
  lanes: string[][],
  nextLane: number,
) {
  if (!state.assignments) return undefined;
  const byId = new Map(state.assignments.byId);
  const current = new Set(lanes.flat());
  for (const id of postIds(state)) {
    if (!current.has(id)) byId.delete(id);
  }
  lanes.forEach((lane, index) => {
    lane.forEach((id) => {
      byId.set(id, index);
    });
  });
  return { byId, nextLane };
}

export const canShuffleTimeline = (state: TimelineShuffleState | null) =>
  !!state && postIds(state).length > 1;

export function reconcileTimelineShuffle(
  state: TimelineShuffleState | null,
  input: TimelineShuffleInput,
): TimelineShuffleState {
  if (
    state?.key !== input.key ||
    state.count !== input.count ||
    state.stableSplitKey !== input.stableSplitKey
  ) {
    return input.stableSplitKey
      ? reconcileStableSplit(null, input)
      : { ...input, lanes: null, nextLane: 0 };
  }
  if (sameItems(state.items, input.items)) return state;
  if (input.stableSplitKey && !state.shuffled)
    return reconcileStableSplit(state, input);
  if (!state.lanes) return { ...state, ...input };

  const currentPosts = postIds(input);
  const currentIds = new Set(currentPosts);
  const previousIds = new Set(state.lanes.flat());
  const firstExisting = currentPosts.findIndex((id) => previousIds.has(id));
  const headEnd = firstExisting < 0 ? currentPosts.length : firstExisting;
  const newHead = currentPosts.slice(0, headEnd);
  const newTail = currentPosts
    .slice(headEnd)
    .filter((id) => !previousIds.has(id));
  const headLanes = distribute(newHead, input.count, state.nextLane);
  const tailLanes = distribute(
    newTail,
    input.count,
    (state.nextLane + newHead.length) % input.count,
  );

  const lanes = state.lanes.map((lane, index) => [
    ...(headLanes[index] ?? []),
    ...lane.filter((id) => currentIds.has(id)),
    ...(tailLanes[index] ?? []),
  ]);
  const nextLane =
    (state.nextLane + newHead.length + newTail.length) % input.count;
  return {
    ...input,
    lanes,
    nextLane,
    shuffled: state.shuffled,
    assignments: updateAssignments(state, lanes, nextLane),
  };
}

export function shuffleTimeline(
  state: TimelineShuffleState,
  seed: number,
): TimelineShuffleState {
  const posts = postIds(state);
  if (posts.length < 2) return state;
  const shuffled = [...posts];
  let random = seed >>> 0;
  for (let index = shuffled.length - 1; index > 0; index--) {
    random = (Math.imul(random, 1664525) + 1013904223) >>> 0;
    const target = Math.floor((random / 0x100000000) * (index + 1));
    const first = shuffled[index];
    const second = shuffled[target];
    if (first === undefined || second === undefined) continue;
    shuffled[index] = second;
    shuffled[target] = first;
  }

  const previous = state.lanes ?? distribute(posts, state.count);
  let lanes = distribute(shuffled, state.count);
  // A click on a small timeline should change its displayed order even if
  // the random permutation happened to reproduce the current arrangement.
  if (lanes.every((lane, index) => sameItems(lane, previous[index] ?? []))) {
    const [first, second] = shuffled;
    if (first !== undefined && second !== undefined) {
      shuffled[0] = second;
      shuffled[1] = first;
      lanes = distribute(shuffled, state.count);
    }
  }

  const nextLane = posts.length % state.count;
  return {
    ...state,
    lanes,
    nextLane,
    shuffled: true,
    assignments: updateAssignments(state, lanes, nextLane),
  };
}

export function shuffledTimelineEntries(
  state: TimelineShuffleState,
  lane: number,
): TimelineEntry[] | undefined {
  if (state.assignments && !state.shuffled) {
    return state.items.flatMap((id, index) => {
      const type = state.classify(id);
      const include =
        type === 'gap' ||
        (type === 'other'
          ? lane === 0
          : typeof id === 'string' && state.assignments?.byId.get(id) === lane);
      return include ? [{ id, index }] : [];
    });
  }
  const orderedIds = state.lanes?.[lane];
  if (!orderedIds) return undefined;

  const indices = new Map<TimelineItem, number>(
    state.items.map((id, index) => [id, index]),
  );
  const posts = orderedIds.flatMap((id) => {
    const index = indices.get(id);
    return index === undefined ? [] : [{ id, index }];
  });
  // Keep the gap and other controls in their chronological slots. Each
  // entry retains its original index so the load-more cursor is unchanged.
  const slots = partitionTimelineEntries(
    state.items,
    state.count,
    lane,
    state.classify,
  );
  const entries: TimelineEntry[] = [];
  let next = 0;
  for (const slot of slots) {
    if (state.classify(slot.id) !== 'post') entries.push(slot);
    else {
      const post = posts[next];
      if (post) {
        entries.push(post);
        next++;
      }
    }
  }
  return entries.concat(posts.slice(next));
}
