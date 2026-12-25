import {createContext, use, useMemo} from 'react';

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
    placeStyles,
    listPlaces,
    visiblePlaces,
    mapFetching: Boolean(query) && result.isFetching,
    mapError: query ? result.error : null,
  };
}
