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
}

export interface TimelineShuffleState extends TimelineShuffleInput {
  lanes: string[][] | null;
  nextLane: number;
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

export const canShuffleTimeline = (state: TimelineShuffleState | null) =>
  !!state && postIds(state).length > 1;

export function reconcileTimelineShuffle(
  state: TimelineShuffleState | null,
  input: TimelineShuffleInput,
): TimelineShuffleState {
  if (state?.key !== input.key || state.count !== input.count) {
    return { ...input, lanes: null, nextLane: 0 };
  }
  if (sameItems(state.items, input.items)) return state;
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

  return {
    ...input,
    lanes: state.lanes.map((lane, index) => [
      ...(headLanes[index] ?? []),
      ...lane.filter((id) => currentIds.has(id)),
      ...(tailLanes[index] ?? []),
    ]),
    nextLane: (state.nextLane + newHead.length + newTail.length) % input.count,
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

  return { ...state, lanes, nextLane: posts.length % state.count };
}

export function shuffledTimelineEntries(
  state: TimelineShuffleState,
  lane: number,
): TimelineEntry[] | undefined {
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
