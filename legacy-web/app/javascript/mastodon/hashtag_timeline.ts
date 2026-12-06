import { createContext } from 'react';

export const expandedHashtagTimeline = {
  tag: 'StabilityAI',
  pageSize: 80,
  retentionLimit: 160,
  retainedAfterTrim: 156,
};

export const mediaOnlyHashtags = ['文鳥', 'gochisou_photo'];
export const maxAdditionalHashtags = 15;

export const ExpandedHashtagTimelineContext = createContext(false);
