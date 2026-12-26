import { useCallback } from 'react';

import { defineMessages, useIntl } from 'react-intl';

import { useAppSelector } from 'mastodon/store';

import type { DeckColumnDefinition } from './deck_layout';

const columnNames = defineMessages({
  COMPOSE: { id: 'deck.column.compose', defaultMessage: 'Compose' },
  HOME: { id: 'column.home', defaultMessage: 'Home' },
  NOTIFICATIONS: {
    id: 'column.notifications',
    defaultMessage: 'Notifications',
  },
  PUBLIC: { id: 'column.public', defaultMessage: 'Federated timeline' },
  REMOTE: { id: 'deck.column.remote', defaultMessage: 'Other servers' },
  COMMUNITY: { id: 'column.community', defaultMessage: 'Local timeline' },
  DIRECT: { id: 'column.direct', defaultMessage: 'Private mentions' },
  FAVOURITES: { id: 'column.favourites', defaultMessage: 'Favorites' },
  BOOKMARKS: { id: 'column.bookmarks', defaultMessage: 'Bookmarks' },
  DIRECTORY: { id: 'column.directory', defaultMessage: 'Browse profiles' },
});

export const useDeckColumnLabel = () => {
  const intl = useIntl();
  const lists = useAppSelector((state) => state.lists);
  return useCallback(
    (column: DeckColumnDefinition) => {
      if (column.id === 'HASHTAG') return `#${column.params?.id ?? ''}`;
      if (column.id === 'LIST') {
        const title = lists.getIn([column.params?.id, 'title']);
        return typeof title === 'string' ? title : (column.params?.id ?? '');
      }
      return column.id in columnNames
        ? intl.formatMessage(columnNames[column.id as keyof typeof columnNames])
        : column.id;
    },
    [intl, lists],
  );
};
