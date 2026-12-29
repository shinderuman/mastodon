import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';

import {
  reconcileTimelineShuffle,
  saveStableSplitAssignments,
  shuffleTimeline,
} from './timeline_shuffle';
import type {
  TimelineShuffleInput,
  TimelineShuffleState,
} from './timeline_shuffle';

interface ShuffleProviderState {
  views: number;
  timeline: TimelineShuffleState | null;
}

interface TimelineShuffleContextValue extends ShuffleProviderState {
  register: () => () => void;
  update: (input: TimelineShuffleInput) => void;
  shuffle: () => void;
}

const initialState: ShuffleProviderState = { views: 0, timeline: null };
const TimelineShuffleContext =
  createContext<TimelineShuffleContextValue | null>(null);

export const useTimelineShuffle = () => useContext(TimelineShuffleContext);

export const TimelineShuffleProvider: React.FC<React.PropsWithChildren> = ({
  children,
}) => {
  const [state, setState] = useState(initialState);

  const register = useCallback(() => {
    setState((current) => ({ ...current, views: current.views + 1 }));
    return () => {
      setState((current) =>
        current.views <= 1
          ? initialState
          : { ...current, views: current.views - 1 },
      );
    };
  }, []);

  const update = useCallback((input: TimelineShuffleInput) => {
    setState((current) => {
      const timeline = reconcileTimelineShuffle(current.timeline, input);
      return timeline === current.timeline ? current : { ...current, timeline };
    });
  }, []);

  const shuffle = useCallback(() => {
    // Generate the seed at click time, outside the state updater so React
    // replaying the updater cannot produce a different permutation.
    const seed = Math.floor(Math.random() * 0x100000000);
    setState((current) =>
      current.timeline
        ? { ...current, timeline: shuffleTimeline(current.timeline, seed) }
        : current,
    );
  }, []);

  useEffect(() => {
    if (state.timeline) saveStableSplitAssignments(state.timeline);
  }, [state.timeline]);

  const value = useMemo(
    () => ({ ...state, register, update, shuffle }),
    [state, register, update, shuffle],
  );
  return (
    <TimelineShuffleContext.Provider value={value}>
      {children}
    </TimelineShuffleContext.Provider>
  );
};
