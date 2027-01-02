// @vitest-environment happy-dom
import './test-setup.ts';

import {useEffect, type ComponentProps} from 'react';

import {createHTTPUtils} from '@orpc/msw';
import {RPCHandler} from '@orpc/server/fetch';
import {contract} from '@places/common/contract';
import type {MapResult} from '@places/common/contract/place';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {act, render, screen, within, waitFor} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {setupServer} from 'msw/node';
import {NuqsTestingAdapter, type OnUrlUpdateFunction} from 'nuqs/adapters/testing';
import {beforeAll, afterAll, afterEach, expect, it, vi} from 'vitest';

import {App} from './App.tsx';
import type * as catalogModule from './catalog.ts';
import {useCatalog} from './catalog.ts';
import type {MapView} from './Map.tsx';
import {bakery, cafe, tag} from './test-places.ts';
import {mockRecording} from './voice/test-recording.ts';

const {places} = createHTTPUtils(contract, {
  prefix: '/rpc',
  handler: router => new RPCHandler(router),
});

const server = setupServer(places.searchMap.handler(() => matches(bakery.id, cafe.id)));

beforeAll(() => server.listen({onUnhandledRequest: 'error'}));
afterAll(() => server.close());

vi.mock('./catalog.ts', async importOriginal => ({
  ...(await importOriginal<typeof catalogModule>()),
  useCatalog: vi.fn(),
}));
vi.mock('./voice/recording.ts', () => ({createRecording: vi.fn()}));
vi.mock('./Map.tsx', () => ({
  MapView({onBoundsChange, target}: ComponentProps<typeof MapView>) {
    useEffect(
      () => onBoundsChange({west: -1, east: 1, north: 1, south: -1}),
      [onBoundsChange],
    );
    return <output aria-label="Map target">{target?.place.name}</output>;
  },
}));

afterEach(() => {
  server.resetHandlers();
  vi.restoreAllMocks();
  vi.resetAllMocks();
});

function matches(...ids: string[]): MapResult {
  return {ids, annotations: [], overlay: null};
}

function readyCatalog() {
  return {
    data: {
      places: new Map([
        [cafe.id, {...cafe, tags: [{...tag, note: null}]}],
        [bakery.id, bakery],
      ]),
      tags: [tag],
      namespaces: [],
      tagCounts: new Map([[tag.id, 1]]),
    },
    isReady: true,
    collections: null,
    error: null,
    retry: vi.fn(),
  };
}

function setup(searchParams = '', status: 'ready' | 'loading' | 'error' = 'ready') {
  // Give the virtual list a viewport in happy-dom.
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(500);
  const client = new QueryClient({defaultOptions: {queries: {retryDelay: 0}}});
  const user = userEvent.setup();
  const onUrlUpdate = vi.fn<OnUrlUpdateFunction>();
  const catalog = readyCatalog();

  vi.mocked(useCatalog).mockReturnValue(
    status === 'ready'
      ? catalog
      : {
          ...catalog,
          data: {...catalog.data, places: new Map()},
          isReady: false,
          error: status === 'error' ? new Error('Catalog unavailable') : null,
        },
  );

  const app = (searchParams: string) => (
    <QueryClientProvider client={client}>
      <NuqsTestingAdapter searchParams={searchParams} hasMemory onUrlUpdate={onUrlUpdate}>
        <App />
      </NuqsTestingAdapter>
    </QueryClientProvider>
  );

  const {rerender} = render(app(searchParams));
  const navigate = (url: string) => rerender(app(url));
  const search = screen.getByRole('textbox', {name: 'Filter saved places'});
  const params = () => onUrlUpdate.mock.lastCall?.[0].searchParams;

  function finishLoading() {
    vi.mocked(useCatalog).mockReturnValue(catalog);
    rerender(app(searchParams));
  }

  return {user, search, params, navigate, finishLoading, retry: catalog.retry};
}

it('opens a saved place from the list and returns to the results', async () => {
  const {user, params} = setup();
  await user.click(await screen.findByRole('button', {name: 'Cafe'}));
  expect(screen.getByRole('heading', {name: 'Cafe'})).toBeVisible();
  expect(params()?.get('place')).toBe(cafe.id);
  await user.click(screen.getByRole('button', {name: 'Places'}));
  expect(screen.queryByRole('heading', {name: 'Cafe'})).toBeNull();
  expect(params()?.has('place')).toBe(false);
});

it('restores a search and place from a shared URL and follows history changes', () => {
  const {search, navigate} = setup(`?q=name[cafe]&place=${cafe.id}`);
  expect(search).toHaveValue('name[cafe]');
  expect(screen.getByRole('heading', {name: 'Cafe'})).toBeVisible();
  navigate(`?q=name[bakery]&place=${bakery.id}`);
  expect(search).toHaveValue('name[bakery]');
  expect(screen.getByRole('heading', {name: 'Bakery'})).toBeVisible();
});

it('drops a missing place while preserving the shared query', async () => {
  const {params} = setup('?q=open[@now]&place=missing');
  await waitFor(() => expect(params()?.get('q')).toBe('open[@now]'));
  expect(params()?.has('place')).toBe(false);
});

it('returns to the search field from details with the slash shortcut', async () => {
  const {user, search} = setup(`?place=${cafe.id}`);
  await user.keyboard('/');
  expect(search).toHaveFocus();
  expect(screen.queryByRole('heading', {name: 'Cafe'})).toBeNull();
});

it('locates a row on the map with Shift+Enter', async () => {
  const {user} = setup();
  const row = await screen.findByRole('button', {name: 'Bakery'});
  row.focus();
  await user.keyboard('{Shift>}{Enter}{/Shift}');
  expect(screen.getByLabelText('Map target')).toHaveTextContent('Bakery');
});

it('applies a complete search to the URL and the result list', async () => {
  const {user, search, params} = setup();
  await screen.findByRole('button', {name: 'Bakery'});

  const searchMap = places.searchMap.handler(({input}) =>
    input?.query === 'name[cafe]' ? matches(cafe.id) : matches(),
  );
  server.use(searchMap);

  await user.click(search);
  await user.paste('name[cafe]');
  expect(screen.getByRole('img', {name: 'Updating places'})).toBeVisible();
  await waitFor(() => expect(screen.getAllByRole('listitem')).toHaveLength(1), {
    timeout: 2000,
  });
  expect(screen.getByRole('list')).toHaveTextContent('Cafe');
  expect(params()?.get('q')).toBe('name[cafe]');
});

it('explains incomplete searches and lets the user reset them', async () => {
  const {user, search} = setup();
  await user.type(search, 'name[[');
  expect(search).toBeInvalid();
  expect(search).toHaveAccessibleDescription(/.+/);
  expect(screen.getByText('Search is incomplete or invalid')).toBeVisible();
  await user.click(screen.getByRole('button', {name: 'Reset search'}));
  expect(search).toBeValid();
  expect(search).toHaveValue('');
});

it('clears a filter with no matches and restores the results', async () => {
  const searchMap = places.searchMap.handler(({input}) =>
    input?.query ? matches() : matches(bakery.id, cafe.id),
  );
  server.use(searchMap);

  const {user, search, params} = setup('?q=name[missing]');
  await user.click(await screen.findByRole('button', {name: 'Clear filters'}));
  expect(search).toHaveValue('');
  expect(params()?.has('q')).toBe(false);
  expect(await screen.findAllByRole('listitem')).toHaveLength(2);
});

it('sorts the current search by recently saved', async () => {
  const {user} = setup('?q=open[@now]');
  await screen.findByRole('button', {name: 'Cafe'});

  const searchMap = places.searchMap.handler(({input}) =>
    input?.sort === 'recently-saved' && input.query === 'open[@now]'
      ? matches(cafe.id, bakery.id)
      : matches(bakery.id, cafe.id),
  );
  server.use(searchMap);

  await user.selectOptions(
    screen.getByRole('combobox', {name: 'Sort places'}),
    'Recently saved',
  );
  await waitFor(() =>
    expect(screen.getAllByRole('listitem')[0]).toHaveTextContent('Cafe'),
  );
});

it('retries a failed search and recovers the results', async () => {
  server.use(places.searchMap.error('SERVICE_UNAVAILABLE', {message: 'Offline'}));
  const {user} = setup();
  expect(await screen.findByRole('alert')).toHaveTextContent('Offline');
  server.resetHandlers();
  await user.click(screen.getByRole('button', {name: 'Try again'}));
  expect(await screen.findAllByRole('listitem')).toHaveLength(2);
});

it('adds a tag filter to an existing search from the menu', async () => {
  const {user, search} = setup('?q=open[@now]');
  await user.click(screen.getByRole('button', {name: 'Search filters'}));
  await user.click(await screen.findByRole('button', {name: 'Tag'}));
  await user.click(await screen.findByRole('option', {name: 'coffee'}));
  expect(search).toHaveValue('(open[@now]) tag[="coffee"]');
});

it('filters by a tag from place details and closes the selection', async () => {
  const {user, search} = setup(`?place=${cafe.id}`);
  const chip = screen
    .getAllByRole('button', {name: 'Filter by coffee'})
    .find(button => !button.closest('[inert]'))!;
  await user.click(chip);
  expect(search).toHaveValue('tag[="coffee"]');
  expect(screen.queryByRole('heading', {name: 'Cafe'})).toBeNull();
});

async function editTags(name: string) {
  const {user} = setup();
  const button = await screen.findByRole('button', {name});
  const row = button.closest<HTMLElement>('[role=listitem]')!;
  await user.click(within(row).getByRole('combobox', {name: 'Edit tags'}));
  return user;
}

it('assigns a tag from the row picker', async () => {
  const save = vi.fn();

  const assignTag = places.tag.handler(({input}) => {
    save(input);
    return {
      placeId: bakery.id,
      tagId: tag.id,
      note: null,
      createdAt: new Date(),
      txid: 1,
    };
  });
  server.use(assignTag);

  const user = await editTags('Bakery');
  await user.click(await screen.findByRole('option', {name: 'coffee'}));
  await waitFor(() =>
    expect(save).toHaveBeenCalledWith({placeId: bakery.id, tag: tag.id}),
  );
});

it('reports a failed removal of an assigned tag', async () => {
  server.use(places.untag.error('NOT_FOUND'));
  const user = await editTags('Cafe');
  await user.click(await screen.findByRole('option', {name: 'coffee', selected: true}));
  await user.keyboard('{Escape}');
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not update tags');
});

it('preserves a shared selection while the catalog loads', async () => {
  const {finishLoading} = setup(`?place=${cafe.id}`, 'loading');
  expect(screen.getByRole('img', {name: 'Updating places'})).toBeVisible();
  finishLoading();
  expect(await screen.findByRole('heading', {name: 'Cafe'})).toBeVisible();
});

it('offers a retry when the catalog fails to load', async () => {
  const {user, retry} = setup('', 'error');
  expect(screen.getByRole('alert')).toHaveTextContent('Catalog unavailable');
  await user.click(screen.getByRole('button', {name: 'Try again'}));
  expect(retry).toHaveBeenCalledOnce();
});

it('applies a voice revision and leaves place details', async () => {
  const {result} = mockRecording();
  const {user, search, params} = setup(`?place=${cafe.id}&q=name[cafe]`);
  await user.click(screen.getByRole('button', {name: 'Search by voice'}));
  await act(async () => {
    result.resolve('open[@now]');
    await result.promise;
  });
  expect(search).toHaveValue('open[@now]');
  await waitFor(() => expect(params()?.get('q')).toBe('open[@now]'));
  expect(params()?.has('place')).toBe(false);
});

it('adds an opening time from the filter submenu', async () => {
  const {user, search} = setup();
  await user.click(screen.getByRole('button', {name: 'Search filters'}));
  await user.click(screen.getByRole('button', {name: 'Open'}));
  await user.click(await screen.findByRole('button', {name: 'In 30m'}));
  expect(search).toHaveValue('open[in:30m]');
});

it('expands and collapses the drawer from the keyboard', async () => {
  const {user} = setup();
  const handle = screen.getByRole('button', {name: 'Expand places'});
  handle.focus();
  await user.keyboard('{End}');
  expect(screen.getByRole('button', {name: 'Collapse places'})).toHaveAttribute(
    'aria-expanded',
    'true',
  );
  await user.keyboard('{Home}');
  expect(handle).toHaveAttribute('aria-expanded', 'false');
});

it('removes an assigned tag from the row picker', async () => {
  const save = vi.fn();

  const untag = places.untag.handler(({input}) => {
    save(input);
    return {
      placeId: cafe.id,
      tagId: tag.id,
      removed: true,
      txid: 1,
    };
  });
  server.use(untag);

  const user = await editTags('Cafe');
  await user.click(await screen.findByRole('option', {name: 'coffee', selected: true}));
  await waitFor(() => expect(save).toHaveBeenCalledWith({placeId: cafe.id, tag: tag.id}));
});
