import {useCallback, useEffect, useMemo, useState, type ReactNode} from 'react';

import {Button} from '@base-ui/react/button';
import {ORPCError} from '@orpc/client';
import type {PlaceSort, MapResult} from '@places/common/contract/place';
import type {Point} from '@places/common/filter-engine/values/geographic-point';
import {mapUrlKeys, mapUrlParams} from '@places/common/map-url';
import {keepPreviousData, useQuery, type UseQueryResult} from '@tanstack/react-query';
import {Compass, Maximize, PanelLeft, RotateCcw, Search} from 'lucide-react';
import {useQueryState} from 'nuqs';

import {CatalogTagsContext, useCatalog, type Place} from './catalog.ts';
import {MapView} from './Map.tsx';
import {PlaceDetails} from './PlaceDetails.tsx';
import {PlaceList} from './PlaceList.tsx';
import {PlacesDrawer, type DrawerSnapPoint} from './PlacesDrawer.tsx';
import {
  parseSearch,
  hasFitTargets,
  placesInBounds,
  withUserLocation,
  type Bounds,
  type PlacesOrdering,
} from './query.ts';
import {rpc} from './rpc.ts';
import {SearchProvider, useSearch} from './SearchContext.tsx';
import {SearchFilterMenu} from './SearchFilterMenu.tsx';

const emptyPlaces: Place[] = [];

export function App() {
  const [selectedId, setSelectedId] = useQueryState(
    mapUrlKeys.selectedId,
    mapUrlParams.selectedId,
  );
  const catalog = useCatalog();
  const selected = selectedId ? (catalog.places.get(selectedId) ?? null) : null;
  const clearSelection = useCallback(() => void setSelectedId(null), [setSelectedId]);

  useEffect(() => {
    if (catalog.isReady && selectedId !== null && !selected) {
      clearSelection();
    }
  }, [catalog.isReady, selectedId, selected, clearSelection]);

  return (
    <SearchProvider onTagAdded={clearSelection}>
      <CatalogTagsContext value={catalog.tags}>
        <PlacesApp
          catalog={catalog}
          selectedId={selectedId}
          selected={selected}
          setSelectedId={setSelectedId}
        />
      </CatalogTagsContext>
    </SearchProvider>
  );
}

function getResultsStatus(
  pending: boolean,
  errors: Array<Error | null>,
): 'pending' | 'error' | 'ready' {
  if (errors.some(Boolean)) {
    return 'error';
  }

  return pending ? 'pending' : 'ready';
}

function useFiltering(
  search: string,
  query: string,
  result: UseQueryResult<MapResult>,
  pending: boolean,
) {
  const [displayedQuery, setDisplayedQuery] = useState(query);

  if (displayedQuery !== query && (!query || !result.isPlaceholderData)) {
    setDisplayedQuery(query);
  }

  return pending && search.trim() !== displayedQuery;
}

function usePlaceSearch(
  query: string,
  ordering: PlacesOrdering,
  enabled: boolean,
  places: ReturnType<typeof useCatalog>['places'],
  bounds: Bounds | null,
) {
  const {sort, referenceLocation} = ordering;

  const searchOptions = rpc.places.searchMap.queryOptions({
    input: {
      query,
      sort,
      referenceLocation: referenceLocation
        ? `point(${referenceLocation.longitude.toFixed(8)}, ${referenceLocation.latitude.toFixed(8)})`
        : undefined,
    },
    enabled,
    placeholderData: keepPreviousData,
    retry: (count, error) =>
      !(error instanceof ORPCError && error.code === 'BAD_REQUEST') && count < 1,
  });

  const result = useQuery(searchOptions);
  const orderedPlaces = useMemo(
    () => result.data?.ids.flatMap(id => places.get(id) ?? []) ?? emptyPlaces,
    [places, result.data],
  );
  const catalogPlaces = useMemo(() => [...places.values()], [places]);
  const matches = query ? orderedPlaces : catalogPlaces;
  const mapResult = query ? result.data : undefined;
  const listPlaces = useMemo(
    () => (bounds ? placesInBounds(orderedPlaces, bounds) : emptyPlaces),
    [bounds, orderedPlaces],
  );
  const visiblePlaces = useMemo(
    () => (query || !bounds ? listPlaces : placesInBounds(catalogPlaces, bounds)),
    [bounds, catalogPlaces, listPlaces, query],
  );

  return {
    result,
    matches,
    mapResult,
    listPlaces,
    visiblePlaces,
    mapFetching: Boolean(query) && result.isFetching,
    mapError: query ? result.error : null,
  };
}

function PlacesApp({
  catalog,
  selectedId,
  selected,
  setSelectedId,
}: {
  catalog: ReturnType<typeof useCatalog>;
  selectedId: string | null;
  selected: Place | null;
  setSelectedId: (id: string | null) => void;
}) {
  const [bounds, setBounds] = useState<Bounds | null>(null);
  const [mapTarget, setMapTarget] = useState<{
    place: Place;
    request: number;
  } | null>(null);
  const {search, setSearch, appliedSearch, applySearch} = useSearch();
  const parsedSearch = useMemo(() => parseSearch(search), [search]);
  const [debouncedSearch, setDebouncedSearch] = useState(appliedSearch);
  const [collapsed, setCollapsed] = useState(false);
  const [, setZoom] = useQueryState(mapUrlKeys.fitResults, mapUrlParams.fitResults);
  const [snapPoint, setSnapPoint] = useState<DrawerSnapPoint>(() =>
    selectedId ? 'middle' : 'peek',
  );
  const [ordering, setOrdering] = useState<PlacesOrdering>({sort: 'name'});
  const {result, matches, mapResult, listPlaces, visiblePlaces, mapFetching, mapError} =
    usePlaceSearch(
      debouncedSearch.trim(),
      ordering,
      !parsedSearch.error && search === debouncedSearch,
      catalog.places,
      bounds,
    );
  const select = useCallback(
    (place: Place) => {
      setSelectedId(place.id);
      setCollapsed(false);
      setSnapPoint(point => (point === 'peek' ? 'middle' : point));
    },
    [setSelectedId],
  );
  const pending =
    !parsedSearch.error &&
    ((!catalog.isReady && !catalog.error) || mapFetching || search !== debouncedSearch);

  const resultsStatus = getResultsStatus(pending, [
    parsedSearch.error,
    mapError,
    catalog.error,
  ]);

  const filtering = useFiltering(
    search,
    debouncedSearch.trim(),
    result,
    resultsStatus === 'pending',
  );

  useEffect(() => {
    if (parsedSearch.error) {
      return;
    }

    const timeout = window.setTimeout(() => {
      setDebouncedSearch(search);
      applySearch(search);
    }, 600);
    return () => window.clearTimeout(timeout);
  }, [search, parsedSearch, applySearch]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setSelectedId(null);
      }

      const target = event.target;
      const editing =
        target instanceof HTMLElement &&
        (target.isContentEditable ||
          target.closest(
            'input, textarea, select, [role="combobox"], [role="listbox"]',
          ) !== null);

      if (
        editing ||
        event.defaultPrevented ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        event.repeat
      ) {
        return;
      }

      if (event.key === '[') {
        event.preventDefault();
        document.getElementById('sidebar-toggle')?.focus();
        setCollapsed(value => !value);
      }

      if (event.key === '/') {
        event.preventDefault();
        setSelectedId(null);
        setCollapsed(false);
        window.requestAnimationFrame(() => document.getElementById('search')?.focus());
      }
    }

    function updateShift(event: KeyboardEvent) {
      document.documentElement.toggleAttribute('data-shift-pressed', event.shiftKey);
    }

    function releaseShift() {
      document.documentElement.removeAttribute('data-shift-pressed');
    }

    window.addEventListener('keydown', onKey);
    window.addEventListener('keydown', updateShift);
    window.addEventListener('keyup', updateShift);
    window.addEventListener('blur', releaseShift);

    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keydown', updateShift);
      window.removeEventListener('keyup', updateShift);
      window.removeEventListener('blur', releaseShift);
      releaseShift();
    };
  }, [setSelectedId]);

  function resetFilters() {
    setSearch('');
    setDebouncedSearch('');
    applySearch('');
  }

  function updateSort(sort: PlaceSort) {
    setOrdering(current => ({...current, sort}));
  }

  function zoomToFilter() {
    setSnapPoint('peek');
    void setZoom(true);
  }

  function showOnMap(place: Place) {
    setSnapPoint('peek');
    setMapTarget(current => ({place, request: (current?.request ?? 0) + 1}));
  }
  const updateUserLocation = useCallback((location: Point, accuracy: number) => {
    setOrdering(current => withUserLocation(current, location, accuracy));
  }, []);

  return (
    <main>
      <header className="topbar">
        <Button
          id="sidebar-toggle"
          className="icon-button"
          aria-label={collapsed ? 'Open sidebar' : 'Close sidebar'}
          aria-expanded={!collapsed}
          aria-controls="places-sidebar"
          aria-keyshortcuts="["
          title="Toggle sidebar ([)"
          onClick={() => setCollapsed(value => !value)}
        >
          <PanelLeft size={17} />
        </Button>
        <a href="/" className="brand">
          <Compass size={17} />
          places
        </a>
        <span className="header-shortcuts">
          <kbd>[</kbd> sidebar <kbd>/</kbd> search
        </span>
      </header>
      <div className="workspace">
        <aside
          id="places-sidebar"
          className="places-panel"
          data-sidebar-collapsed={collapsed || undefined}
          data-showing-details={Boolean(selected) || undefined}
          aria-label="Places"
        >
          {!selected && (
            <div className="panel-heading">
              <h1>Places</h1>
            </div>
          )}
          <PlaceSearch
            search={search}
            error={parsedSearch.error?.message}
            filterMenu={
              <SearchFilterMenu
                visiblePlaces={visiblePlaces}
                allPlaces={catalog.places}
                onClear={resetFilters}
              />
            }
            onChange={value => {
              setSelectedId(null);
              setSearch(value);
            }}
          />
          <PlacesDrawer snapPoint={snapPoint} onSnapPointChange={setSnapPoint}>
            {selected ? (
              <PlaceDetails place={selected} onClose={() => setSelectedId(null)} />
            ) : (
              <>
                <SearchResultsHeading
                  count={visiblePlaces.length}
                  canZoom={
                    resultsStatus === 'ready' && hasFitTargets(matches.length, mapResult)
                  }
                  onZoom={zoomToFilter}
                  hasBounds={Boolean(bounds)}
                  hasSearch={Boolean(search)}
                  invalidSearch={Boolean(parsedSearch.error)}
                  ordering={ordering}
                  pending={pending}
                  onReset={resetFilters}
                  onSortChange={updateSort}
                />
                {catalog.error && (
                  <div className="query-error" role="alert">
                    <p>{catalog.error.message}</p>
                    <Button onClick={() => void catalog.retry()}>Try again</Button>
                  </div>
                )}
                <SearchResultList
                  listKey={`${debouncedSearch}:${ordering.sort}`}
                  places={listPlaces}
                  hasSearch={Boolean(search)}
                  invalidSearch={Boolean(parsedSearch.error)}
                  pending={pending || result.isFetching}
                  result={result}
                  onReset={resetFilters}
                  onSelect={select}
                  onLocate={showOnMap}
                />
                <div className="panel-footer">
                  <span className="green-dot" />
                  Showing places in the map area.
                </div>
              </>
            )}
          </PlacesDrawer>
        </aside>
        <section className="map-pane" aria-label="Map of saved places">
          <MapView
            places={matches}
            filtering={filtering}
            resultsStatus={resultsStatus}
            mapResult={mapResult}
            selectedId={selectedId}
            selected={selected}
            target={mapTarget}
            onSelect={select}
            onBoundsChange={setBounds}
            onUserLocationChange={updateUserLocation}
          />
        </section>
      </div>
    </main>
  );
}

function PlaceSearch({
  search,
  error,
  filterMenu,
  onChange,
}: {
  search: string;
  error: string | undefined;
  filterMenu: ReactNode;
  onChange: (value: string) => void;
}) {
  return (
    <div className="panel-search">
      <div className="search-wrap">
        <Search size={18} />
        <textarea
          id="search"
          rows={1}
          enterKeyHint="search"
          aria-label="Filter saved places"
          aria-invalid={Boolean(error)}
          aria-describedby={error ? 'search-error' : undefined}
          placeholder="name[coffee] or tag[type.cafe]"
          value={search}
          onKeyDown={event => {
            if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
              event.preventDefault();
            }
          }}
          onChange={event => onChange(event.currentTarget.value.replaceAll('\n', ' '))}
        />
        {filterMenu}
      </div>
      {error && (
        <div id="search-error" className="query-error" role="status">
          <p>{error}</p>
        </div>
      )}
    </div>
  );
}

function SearchResultsHeading({
  count,
  canZoom,
  onZoom,
  hasBounds,
  hasSearch,
  invalidSearch,
  ordering: {sort, referenceLocation},
  pending,
  onReset,
  onSortChange,
}: {
  count: number;
  canZoom: boolean;
  onZoom: () => void;
  hasBounds: boolean;
  hasSearch: boolean;
  invalidSearch: boolean;
  ordering: PlacesOrdering;
  pending: boolean;
  onReset: () => void;
  onSortChange: (sort: PlaceSort) => void;
}) {
  return (
    <div className="results-heading" role="status">
      <span className="result-count">
        <span>
          {invalidSearch ? (
            'Search is incomplete or invalid'
          ) : pending ? (
            'Updating places…'
          ) : hasBounds ? (
            <>
              <strong>{count}</strong> places in this area
            </>
          ) : (
            'Waiting for map…'
          )}
        </span>
        <Button
          className="icon-button"
          title="Zoom to filter"
          aria-label="Zoom to filter"
          disabled={!canZoom}
          onClick={onZoom}
        >
          <Maximize size={14} />
        </Button>
      </span>
      <span className="results-actions">
        {hasSearch && (
          <Button
            className="icon-button"
            title="Reset search"
            aria-label="Reset search"
            onClick={onReset}
          >
            <RotateCcw size={14} />
          </Button>
        )}
        <select
          className="sort-control"
          aria-label="Sort places"
          value={sort}
          onChange={event => onSortChange(event.target.value as PlaceSort)}
        >
          <option value="name">Name</option>
          <option value="recently-saved">Recently saved</option>
          <option value="recently-recommended">Recently recommended</option>
          {referenceLocation && (
            <>
              <option value="distance">Nearest</option>
              <option value="distance-desc">Farthest</option>
            </>
          )}
        </select>
      </span>
    </div>
  );
}

function SearchResultList({
  listKey,
  places,
  hasSearch,
  invalidSearch,
  pending,
  result,
  onReset,
  onSelect,
  onLocate,
}: {
  listKey: string;
  places: Place[];
  hasSearch: boolean;
  invalidSearch: boolean;
  pending: boolean;
  result: UseQueryResult<MapResult>;
  onReset: () => void;
  onSelect: (place: Place) => void;
  onLocate: (place: Place) => void;
}) {
  return (
    <>
      {result.isError && !invalidSearch && (
        <div className="query-error" role="alert">
          <p>Could not load places.</p>
          <p>{result.error.message}</p>
          <Button onClick={() => void result.refetch()}>Try again</Button>
        </div>
      )}
      <PlaceList
        key={listKey}
        places={places}
        pending={pending}
        onSelect={onSelect}
        onLocate={onLocate}
      >
        {result.isSuccess && !invalidSearch && !pending && !places.length && (
          <div className="empty">
            <Search size={26} />
            <h2>No places here yet</h2>
            <p>
              {`Move the map or zoom out${hasSearch ? ', or clear your filters' : ''} to explore your saved places.`}
            </p>
            {hasSearch && <Button onClick={onReset}>Clear filters</Button>}
          </div>
        )}
      </PlaceList>
    </>
  );
}
