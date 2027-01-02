// @vitest-environment happy-dom
import './test-setup.ts';

import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {render, screen, within} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {expect, it, onTestFinished, vi} from 'vitest';

import type {Place} from './catalog.ts';
import {PlaceDetails} from './PlaceDetails.tsx';
import {PlaceTags} from './PlaceTags.tsx';
import {ResultsContext, usePlaceSearch, useResults} from './ResultsContext.tsx';
import {rpc} from './rpc.ts';
import * as tagPicker from './TagPicker.tsx';
import {cafe, bakery} from './test-places.ts';

const catalog = new Map([
  [cafe.id, cafe],
  [bakery.id, bakery],
]);

const input = {query: 'coffee', sort: 'name'} as const;
const bounds = {west: -1, east: 1, north: 1, south: -1};

function Results({listKey, details}: {listKey: string; details: boolean}) {
  const results = usePlaceSearch(input.query, input, false, catalog, bounds);

  return (
    <ResultsContext value={results}>
      <Rows key={listKey} />
      {details && (
        <aside>
          <PlaceDetails place={bakery} onClose={vi.fn()} />
        </aside>
      )}
    </ResultsContext>
  );
}

function Rows() {
  const {listPlaces, visiblePlaces} = useResults();

  return (
    <ul data-count={visiblePlaces.length}>
      {listPlaces.map(place => (
        <li key={place.id}>
          {place.name}
          <PlaceTags place={place} />
        </li>
      ))}
    </ul>
  );
}

function setup() {
  const client = new QueryClient();
  const user = userEvent.setup();
  const {rerender} = render(<QueryClientProvider client={client} />);
  onTestFinished(() => client.clear());

  function refresh(matches: Place[], {listKey = 'initial', details = false} = {}) {
    client.setQueryData(rpc.places.searchMap.queryOptions({input}).queryKey, {
      ids: matches.map(place => place.id),
      annotations: [],
      overlay: null,
    });
    rerender(
      <QueryClientProvider client={client}>
        <Results listKey={listKey} details={details} />
      </QueryClientProvider>,
    );
    const list = screen.getByRole('list', {hidden: true});
    expect(list).toHaveAttribute('data-count', String(matches.length));
    return list.textContent;
  }

  return {user, refresh};
}

it('skips closed pickers when other search results change', () => {
  const {refresh} = setup();
  const picker = vi.spyOn(tagPicker, 'TagPicker');
  onTestFinished(() => {
    picker.mockRestore();
  });

  refresh([cafe, bakery]);
  expect(picker).toHaveBeenCalled();
  picker.mockClear();

  refresh([cafe]);
  expect(picker).not.toHaveBeenCalled();
});

it('retains a place from details through opening and closing its picker', async () => {
  const {user, refresh} = setup();
  expect(refresh([cafe], {details: true})).toBe('BakeryCafe');
  const trigger = within(screen.getByRole('complementary')).getByRole('combobox', {
    name: 'Edit tags',
  });
  await user.click(trigger);
  expect(trigger).toHaveAttribute('aria-expanded', 'true');
  await user.click(trigger);
  expect(screen.getByRole('list')).toHaveTextContent('BakeryCafe');
  expect(refresh([cafe, bakery], {details: true})).toBe('CafeBakery');
  expect(refresh([cafe])).toBe('Cafe');
});

it.each(['dismiss', 'remount'])(
  'retains the edited row across search refreshes until %s',
  async action => {
    const {user, refresh} = setup();

    refresh([bakery, cafe]);
    const trigger = within(screen.getByText('Cafe')).getByRole('combobox', {
      name: 'Edit tags',
    });
    await user.click(trigger);
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    expect(refresh([bakery])).toBe('BakeryCafe');
    expect(refresh([cafe, bakery])).toBe('CafeBakery');
    expect(refresh([])).toBe('Cafe');
    expect(trigger).toHaveAttribute('aria-expanded', 'true');

    if (action === 'dismiss') {
      await user.click(trigger);
    } else {
      refresh([], {listKey: 'new search'});
    }

    expect(screen.getByRole('list')).toBeEmptyDOMElement();
  },
);
