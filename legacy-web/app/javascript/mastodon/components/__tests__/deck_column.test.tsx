import { useCallback, useState } from 'react';

import { cleanup, fireEvent, render, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import {
  DeckColumnContext,
  useDeckSplitView,
} from '../../features/ui/util/deck_context';
import { Column } from '../column';

afterEach(cleanup);

const TestPost = () => {
  const split = useDeckSplitView();
  const [clicked, setClicked] = useState(false);
  const handleClick = useCallback(() => {
    setClicked(true);
  }, []);
  return (
    <button type='button' onClick={handleClick}>
      {split ?? 'source'}:{String(clicked)}
    </button>
  );
};

describe('native split columns', () => {
  it('renders independent interactive views and can hide the source', () => {
    const first = document.createElement('div');
    const second = document.createElement('div');
    document.body.append(first, second);
    const deck = {
      uuid: 'ai',
      columnType: 'HASHTAG',
      showSource: true,
      count: 2,
      targets: [
        { index: 0, columnIndex: 1, element: first },
        { index: 1, columnIndex: 2, element: second },
      ],
      scrollPositions: new Map<string, boolean>(),
    };
    const view = (showSource: boolean) => (
      <DeckColumnContext.Provider value={{ ...deck, showSource }}>
        <Column label='#AI'>
          <TestPost />
        </Column>
      </DeckColumnContext.Provider>
    );
    const rendered = render(view(true));
    expect(rendered.getByRole('region', { name: '#AI' })).toBeTruthy();
    const lane = within(first).getByRole('button', { name: '0:false' });
    fireEvent.click(lane);
    expect(within(first).getByRole('button', { name: '0:true' })).toBeTruthy();
    expect(
      within(second).getByRole('button', { name: '1:false' }),
    ).toBeTruthy();
    expect(first.querySelector('.split-column')).toBeTruthy();

    rendered.rerender(view(false));
    expect(rendered.queryByRole('region', { name: '#AI' })).toBeNull();
    expect(within(first).getByRole('button', { name: '0:true' })).toBeTruthy();
    rendered.unmount();
    first.remove();
    second.remove();
  });
});
