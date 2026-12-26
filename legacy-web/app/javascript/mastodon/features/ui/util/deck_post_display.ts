import { createContext } from 'react';

import type { DeckPostDisplay } from './deck_rules';

export const defaultDeckPostDisplay: DeckPostDisplay = {};
export const DeckPostDisplayContext = createContext(defaultDeckPostDisplay);
