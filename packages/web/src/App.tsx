import {useCallback, useEffect, useMemo, useRef, useState, type ReactNode} from 'react';

import {Button} from '@base-ui/react/button';
import type {PlaceSort} from '@places/common/contract/place';
import type {Point} from '@places/common/filter-engine/values/geographic-point';
import {mapUrlKeys, mapUrlParams} from '@places/common/map-url';
import {useHotkeys, useKeyHold} from '@tanstack/react-hotkeys';
import {
  ChevronDown,
  LoaderCircle,
  MapPin,
  Maximize,
  RotateCcw,
  Search,
} from 'lucide-react';
import {useQueryState} from 'nuqs';

import styles from './App.module.css';
import {
  CatalogContext,
  CatalogCollectionsContext,
  useCatalog,
  type Place,
} from './catalog.ts';
import {MapView} from './Map.tsx';
import {PlaceDetails} from './PlaceDetails.tsx';
import {PlaceList} from './PlaceList.tsx';
import {PlacesDrawer, type DrawerSnapPoint} from './PlacesDrawer.tsx';
import {
  parseSearch,
  hasFitTargets,
  withUserLocation,
  type Bounds,
  type PlacesOrdering,
} from './query.ts';
import {ResultsContext, usePlaceSearch, useResults} from './ResultsContext.tsx';
import {SearchProvider, useSearch} from './SearchContext.tsx';
import {SearchFilterMenu} from './SearchFilterMenu.tsx';
import {useVoiceSearch, VoiceControls} from './voice/index.ts';

export function App() {
  const [selectedId, setSelectedId] = useQueryState(
    mapUrlKeys.selectedId,
    mapUrlParams.selectedId,
  );
  const catalog = useCatalog();
  const selected = selectedId ? (catalog.data.places.get(selectedId) ?? null) : null;
  const clearSelection = useCallback(() => void setSelectedId(null), [setSelectedId]);

  useEffect(() => {
    if (catalog.isReady && selectedId !== null && !selected) {
      clearSelection();
    }
  }, [catalog.isReady, selectedId, selected, clearSelection]);

  return (
    <SearchProvider onTagAdded={clearSelection}>
      <CatalogContext value={catalog.data}>
        <CatalogCollectionsContext value={catalog.collections}>
          <PlacesApp
            catalog={catalog}
            selectedId={selectedId}
            selected={selected}
            setSelectedId={setSelectedId}
            clearSelection={clearSelection}
          />
        </CatalogCollectionsContext>
      </CatalogContext>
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

function useSearchInput() {
  const {search, setSearch, appliedSearch, applySearch} = useSearch();
  const parsedSearch = useMemo(() => parseSearch(search), [search]);
  const [debouncedSearch, setDebouncedSearch] = useState(appliedSearch);

  useEffect(() => {
    if (parsedSearch.error || (search === appliedSearch && search === debouncedSearch)) {
      return;
    }

    const timeout = window.setTimeout(() => {
      setDebouncedSearch(search);
      applySearch(search);
    }, 600);
    return () => window.clearTimeout(timeout);
  }, [search, parsedSearch, appliedSearch, debouncedSearch, applySearch]);

  function applySearchImmediately(value: string) {
    setSearch(value);
    setDebouncedSearch(value);
    applySearch(value);
  }

  function resetFilters() {
    applySearchImmediately('');
  }

  return {
    search,
    setSearch,
    parsedSearch,
    debouncedSearch,
    applySearchImmediately,
    resetFilters,
  };
}

function PlacesApp({
  catalog,
  selectedId,
  selected,
  setSelectedId,
  clearSelection,
}: {
  catalog: ReturnType<typeof useCatalog>;
  selectedId: string | null;
  selected: Place | null;
  setSelectedId: (id: string | null) => void;
  clearSelection: () => void;
}) {
  const [bounds, setBounds] = useState<Bounds | null>(null);
  const [mapTarget, setMapTarget] = useState<{
    place: Place;
    request: number;
  } | null>(null);
  const {
    search,
    setSearch,
    parsedSearch,
    debouncedSearch,
    applySearchImmediately,
    resetFilters,
  } = useSearchInput();
  const panel = useRef<HTMLElement>(null);
  const getMapInsetLeft = useCallback(() => {
    if (
      !window.matchMedia('(width > 640px)').matches ||
      panel.current?.dataset.sidebarCollapsed
    ) {
      return 0;
    }

    return panel.current?.getBoundingClientRect().right ?? 0;
  }, []);
  const [collapsed, setCollapsed] = useState(false);
  const [, setZoom] = useQueryState(mapUrlKeys.fitResults, mapUrlParams.fitResults);
  const [snapPoint, setSnapPoint] = useState<DrawerSnapPoint>(() =>
    selectedId ? 'middle' : 'peek',
  );
  const [ordering, setOrdering] = useState<PlacesOrdering>({sort: 'name'});
  const results = usePlaceSearch(
    debouncedSearch.trim(),
    ordering,
    !parsedSearch.error && search === debouncedSearch,
    catalog.data.places,
    bounds,
  );
  const {matches, mapResult, placeStyles, mapFetching, mapError} = results;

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

  useHotkeys(
    [
      {
        hotkey: 'Escape',
        callback: clearSelection,
        options: {enabled: selectedId !== null, ignoreInputs: false},
      },
      {
        hotkey: '[',
        callback: () => setCollapsed(value => !value),
      },
      {
        hotkey: '/',
        callback: () => {
          clearSelection();
          document.getElementById('search')?.focus();
        },
      },
    ],
    {ignoreInputs: true, ignoreDefaultPrevented: true, requireReset: true},
  );

  const shiftPressed = useKeyHold('Shift');

  useEffect(() => {
    document.documentElement.toggleAttribute('data-shift-pressed', shiftPressed);
    return () => document.documentElement.removeAttribute('data-shift-pressed');
  }, [shiftPressed]);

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
    <ResultsContext value={results}>
      <main className={styles.workspace}>
        <aside
          ref={panel}
          className={styles.placesPanel}
          data-sidebar-collapsed={collapsed || undefined}
          aria-label="Places"
        >
          <PlaceSearch
            search={search}
            referencePoint={ordering.referenceLocation}
            error={parsedSearch.error?.message}
            onVoice={value => {
              clearSelection();
              applySearchImmediately(value);
            }}
            filterMenu={<SearchFilterMenu onClear={resetFilters} />}
            onChange={value => {
              clearSelection();
              setSearch(value);
            }}
          />
          <PlacesDrawer
            snapPoint={snapPoint}
            onSnapPointChange={setSnapPoint}
            activeDetails={
              selected
                ? {
                    id: selected.id,
                    content: <PlaceDetails place={selected} onClose={clearSelection} />,
                    onClose: clearSelection,
                  }
                : undefined
            }
          >
            <SearchResultsHeading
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
              <div className={styles.queryError} role="alert">
                <p>{catalog.error.message}</p>
                <Button onClick={() => void catalog.retry()}>Try again</Button>
              </div>
            )}
            <SearchResultList
              listKey={`${debouncedSearch}:${ordering.sort}`}
              hasSearch={Boolean(search)}
              invalidSearch={Boolean(parsedSearch.error)}
              pending={pending}
              onReset={resetFilters}
              onSelect={select}
              onLocate={showOnMap}
            />
          </PlacesDrawer>
        </aside>
        <section className={styles.mapPane} aria-label="Map of saved places">
          <MapView
            getMapInsetLeft={getMapInsetLeft}
            places={matches}
            placeStyles={placeStyles}
            resultsStatus={resultsStatus}
            mapResult={mapResult}
            selectedId={selectedId}
            selected={selected}
            target={mapTarget}
            onSelect={select}
            onDeselect={() => setSelectedId(null)}
            onBoundsChange={setBounds}
            onUserLocationChange={updateUserLocation}
          />
        </section>
      </main>
    </ResultsContext>
  );
}

function PlaceSearch({
  search,
  referencePoint,
  error,
  onVoice,
  filterMenu,
  onChange,
}: {
  search: string;
  referencePoint?: Point;
  error: string | undefined;
  onVoice: (query: string) => void;
  filterMenu: ReactNode;
  onChange: (value: string) => void;
}) {
  const voice = useVoiceSearch({
    currentQuery: search,
    referencePoint,
    onQuery: onVoice,
  });

  return (
    <div className={styles.panelSearch}>
      <div className={styles.searchWrap}>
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
        <VoiceControls voice={voice} idleAction={filterMenu} />
      </div>
      {voice.error && (
        <div className={styles.queryError} role="alert">
          {voice.error}
        </div>
      )}
      {error && (
        <div id="search-error" className={styles.queryError} role="status">
          <p>{error}</p>
        </div>
      )}
    </div>
  );
}

function SearchResultsHeading({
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
  const {visiblePlaces} = useResults();

  return (
    <div className={styles.resultsHeading} role="status">
      <span className={styles.resultCount}>
        {invalidSearch ? (
          'Search is incomplete or invalid'
        ) : hasBounds ? (
          <>
            {pending ? (
              <LoaderCircle
                className={styles.spinner}
                size={14}
                role="img"
                aria-label="Updating places"
              />
            ) : (
              <MapPin size={14} role="img" aria-label="Places" />
            )}
            <strong>{visiblePlaces.length}</strong>
          </>
        ) : (
          'Waiting for map…'
        )}
      </span>
      <span className={styles.resultsActions}>
        <Button
          className={styles.iconButton}
          title="Zoom to filter"
          aria-label="Zoom to filter"
          disabled={!canZoom}
          onClick={onZoom}
        >
          <Maximize size={14} />
        </Button>
        {hasSearch && (
          <Button
            className={styles.iconButton}
            title="Reset search"
            aria-label="Reset search"
            onClick={onReset}
          >
            <RotateCcw size={14} />
          </Button>
        )}
        <span className={styles.sortControl}>
          <select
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
          <ChevronDown size={14} aria-hidden="true" />
        </span>
      </span>
    </div>
  );
}

function SearchResultList({
  listKey,
  hasSearch,
  invalidSearch,
  pending: searchPending,
  onReset,
  onSelect,
  onLocate,
}: {
  listKey: string;
  hasSearch: boolean;
  invalidSearch: boolean;
  pending: boolean;
  onReset: () => void;
  onSelect: (place: Place) => void;
  onLocate: (place: Place) => void;
}) {
  const {result, listPlaces, placeStyles} = useResults();
  const pending = searchPending || result.isFetching;

  return (
    <>
      {result.isError && !invalidSearch && (
        <div className={styles.queryError} role="alert">
          <p>Could not load places.</p>
          <p>{result.error.message}</p>
          <Button onClick={() => void result.refetch()}>Try again</Button>
        </div>
      )}
      <PlaceList
        key={listKey}
        placeStyles={placeStyles}
        places={listPlaces}
        pending={pending}
        onSelect={onSelect}
        onLocate={onLocate}
      >
        {result.isSuccess && !invalidSearch && !pending && !listPlaces.length && (
          <div className={styles.empty}>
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
