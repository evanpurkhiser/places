// @vitest-environment happy-dom
import {act, createElement} from 'react';

import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {createRoot} from 'react-dom/client';
import {expect, it, onTestFinished, vi} from 'vitest';

import type {Place} from './catalog.ts';
import {PlaceDetails} from './PlaceDetails.tsx';
import {PlaceTags} from './PlaceTags.tsx';
import {ResultsContext, usePlaceSearch, useResults} from './ResultsContext.tsx';
import {rpc} from './rpc.ts';
import * as tagPicker from './TagPicker.tsx';

const cafe: Place = {
  id: 'cafe',
  name: 'Cafe',
  formattedAddress: 'New York',
  googlePlaceId: 'cafe',
  createdAt: '2026-01-01',
  coordinates: {longitude: 0, latitude: 0},
  userNote: null,
  timeZone: null,
  businessStatus: null,
  hoursWeeklyOpen: null,
  tags: [],
  sources: [],
  savedBy: [],
};

const bakery = {...cafe, id: 'bakery', name: 'Bakery'};

const catalog = new Map([
  [cafe.id, cafe],
  [bakery.id, bakery],
]);

const input = {query: 'coffee', sort: 'name'} as const;
const bounds = {west: -1, east: 1, north: 1, south: -1};

function Results({listKey, details}: {listKey: string; details: boolean}) {
  const results = usePlaceSearch(input.query, input, false, catalog, bounds);

  return createElement(
    ResultsContext,
    {value: results},
    createElement(Rows, {key: listKey}),
    details && createElement(PlaceDetails, {place: bakery, onClose: vi.fn()}),
  );
}

function Rows() {
  const {listPlaces, visiblePlaces} = useResults();

  return createElement(
    'div',
    {'data-count': visiblePlaces.length},
    listPlaces.map(place =>
      createElement(
        'div',
        {key: place.id},
        place.name,
        createElement(PlaceTags, {place}),
      ),
    ),
  );
}

function setup() {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const element = document.body.appendChild(document.createElement('div'));
  const root = createRoot(element);
  const client = new QueryClient();

  onTestFinished(async () => {
    await act(() => root.unmount());
    element.remove();
    client.clear();
    vi.unstubAllGlobals();
  });

  async function render(matches: Place[], {listKey = 'initial', details = false} = {}) {
    client.setQueryData(rpc.places.searchMap.queryOptions({input}).queryKey, {
      ids: matches.map(place => place.id),
      annotations: [],
      overlay: null,
    });
    const results = createElement(Results, {listKey, details});
    await act(() => root.render(createElement(QueryClientProvider, {client}, results)));
    expect(element.firstElementChild?.getAttribute('data-count')).toBe(
      String(matches.length),
    );
    return element.firstElementChild?.textContent;
  }

  return {element, render};
}

it('skips closed pickers when other search results change', async () => {
  const {render} = setup();
  const picker = vi.spyOn(tagPicker, 'TagPicker');
  onTestFinished(() => {
    picker.mockRestore();
  });

  await render([cafe, bakery]);
  expect(picker).toHaveBeenCalled();
  picker.mockClear();

  await render([cafe]);
  expect(picker).not.toHaveBeenCalled();
});

it('retains a place from details through opening and closing its picker', async () => {
  const {element, render} = setup();
  expect(await render([cafe], {details: true})).toBe('BakeryCafe');
  const trigger = element.querySelectorAll<HTMLButtonElement>(
    '[aria-label="Edit tags"]',
  )[2]!;
  await act(() => trigger.click());
  expect(trigger.getAttribute('aria-expanded')).toBe('true');
  await act(() => trigger.click());
  expect(element.firstElementChild?.textContent).toBe('BakeryCafe');
  expect(await render([cafe, bakery], {details: true})).toBe('CafeBakery');
  expect(await render([cafe])).toBe('Cafe');
});

it.each(['dismiss', 'remount'])(
  'retains the edited row across search refreshes until %s',
  async action => {
    const {element, render} = setup();

    await render([bakery, cafe]);
    const trigger = element.querySelectorAll<HTMLButtonElement>(
      '[aria-label="Edit tags"]',
    )[1]!;
    await act(() => trigger.click());
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(await render([bakery])).toBe('BakeryCafe');
    expect(await render([cafe, bakery])).toBe('CafeBakery');
    expect(await render([])).toBe('Cafe');
    expect(trigger.getAttribute('aria-expanded')).toBe('true');

    if (action === 'dismiss') {
      await act(() => trigger.click());
    } else {
      await render([], {listKey: 'new search'});
    }

    expect(element.textContent).toBe('');
  },
);
