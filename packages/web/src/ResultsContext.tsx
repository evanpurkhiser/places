import {createContext, use, useEffect, useEffectEvent, useMemo, useState} from 'react';

import {ORPCError} from '@orpc/client';
import {keepPreviousData, useQuery} from '@tanstack/react-query';

import type {Place, PlacesById} from './catalog.ts';
import {stylesByPlaceId} from './place-styles.ts';
import {placesInBounds, type Bounds, type PlacesOrdering} from './query.ts';
import {rpc} from './rpc.ts';

const emptyPlaces: Place[] = [];

export const ResultsContext = createContext<ReturnType<typeof usePlaceSearch> | null>(
  null,
);

export function useResults() {
  const results = use(ResultsContext);

  if (!results) {
    throw new Error('useResults requires a ResultsContext provider');
  }

  return results;
}

export function usePlaceSearch(
  query: string,
  ordering: PlacesOrdering,
  enabled: boolean,
  places: PlacesById,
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
  const placeStyles = useMemo(
    () => stylesByPlaceId(mapResult?.annotations ?? []),
    [mapResult?.annotations],
  );
  const filteredPlaces = useMemo(
    () => (bounds ? placesInBounds(orderedPlaces, bounds) : emptyPlaces),
    [bounds, orderedPlaces],
  );
  const visiblePlaces = useMemo(
    () => (query || !bounds ? filteredPlaces : placesInBounds(catalogPlaces, bounds)),
    [bounds, catalogPlaces, filteredPlaces, query],
  );

  const {listPlaces, retainPlace} = usePlaceRetention(filteredPlaces, places);

  return {
    result,
    matches,
    mapResult,
    placeStyles,
    listPlaces,
    retainPlace,
    visiblePlaces,
    mapFetching: Boolean(query) && result.isFetching,
    mapError: query ? result.error : null,
  };
}

export function useRetainPlace(id: Place['id'] | undefined) {
  const results = id ? use(ResultsContext) : null;

  // Capture the row position once, even as the search results refresh.
  const start = useEffectEvent((placeId: string) => results?.retainPlace(placeId));

  useEffect(() => {
    if (id) {
      return start(id);
    }
  }, [id]);
}

interface RetainedPlace {
  id: string;
  index: number;
}

function usePlaceRetention(matches: Place[], catalog: PlacesById) {
  const [retained, setRetained] = useState<RetainedPlace[]>([]);

  function retainPlace(id: string) {
    const index = matches.findIndex(place => place.id === id);
    const entry = {id, index: Math.max(0, index)};

    // Details and the tag picker can independently retain the same place.
    setRetained(current => [...current, entry]);

    return () => {
      setRetained(current => current.filter(item => item !== entry));
    };
  }

  const listPlaces = useMemo(
    () =>
      retained.reduce((rows, {id, index}) => {
        const place = catalog.get(id);

        if (!place || rows.some(row => row.id === id)) {
          return rows;
        }

        return rows.toSpliced(index, 0, place);
      }, matches),
    [matches, catalog, retained],
  );

  return {listPlaces, retainPlace};
}
