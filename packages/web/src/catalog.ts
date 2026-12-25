import {createContext, useContext, useEffect, useMemo, useRef, useState} from 'react';

import {snakeCamelMapper} from '@electric-sql/client';
import {
  catalogSnapshot,
  type CatalogSnapshot,
  type CatalogTag,
} from '@places/common/contract/catalog';
import type {Point} from '@places/common/filter-engine/values/geographic-point';
import {
  electricCollectionOptions,
  type ElectricCollectionUtils,
} from '@tanstack/electric-db-collection';
import {createCollection, useLiveQuery} from '@tanstack/react-db';
import {
  useIsMutating,
  useQuery,
  useQueryClient,
  useMutation,
} from '@tanstack/react-query';
import type {ZodType} from 'zod';

import {decodeCatalogCoordinates} from './catalog-geography.ts';
import {runCatalogMutation, type CatalogMutation} from './catalog-mutation.ts';
import {rpc} from './rpc.ts';
import {countPlaceTags, type TagUsageCounts} from './tag-ranking.ts';

const tables = catalogSnapshot.shape;
const catalogKey = ['place-catalog'] as const;

// Bump a table's version when its persisted shape changes.
const catalogSchemaVersions: Record<keyof CatalogSnapshot, number> = {
  places: 3,
  tags: 2,
  namespaces: 1,
  place_tags: 2,
  sources: 1,
  place_sources: 1,
  users: 1,
  place_saves: 1,
};

export type PlacesById = ReadonlyMap<Place['id'], Place>;

export const CatalogContext = createContext<{
  namespaces: CatalogSnapshot['namespaces'];
  tags: CatalogTag[];
  /**
   * All saved places keyed by place ID, including those outside the viewport.
   */
  places: PlacesById;
  /**
   * Tag ID to the number of saved places carrying it. Missing IDs have zero uses.
   */
  tagCounts: TagUsageCounts;
}>({namespaces: [], tags: [], places: new Map(), tagCounts: new Map()});

export type CatalogCollections = Awaited<ReturnType<typeof openCatalog>>;
export const CatalogCollectionsContext = createContext<CatalogCollections | null>(null);

export type Place = Omit<CatalogSnapshot['places'][number], 'coordinates'> & {
  coordinates: Point;
  tags: Array<CatalogTag & {note: string | null}>;
  sources: CatalogSnapshot['sources'];
  savedBy: Array<{userId: string; username: string; savedAt: string}>;
};

async function openCatalog() {
  const {
    BrowserCollectionCoordinator,
    createBrowserWASQLitePersistence,
    openBrowserWASQLiteOPFSDatabase,
    persistedCollectionOptions,
  } = await import('@tanstack/browser-db-sqlite-persistence');
  const databaseName = 'places-catalog.sqlite';
  const database = await openBrowserWASQLiteOPFSDatabase({databaseName});

  const persistence = createBrowserWASQLitePersistence({
    database,
    coordinator: new BrowserCollectionCoordinator({dbName: databaseName}),
  });

  function sync<Table extends keyof CatalogSnapshot>(
    table: Table,
    getKey: (row: CatalogSnapshot[Table][number]) => string,
  ) {
    type Row = CatalogSnapshot[Table][number];
    type Utils = ElectricCollectionUtils<Row>;
    const collectionOptions = persistedCollectionOptions<
      Row,
      string | number,
      never,
      Utils
    >({
      ...electricCollectionOptions<Row>({
        id: `catalog-${table}`,
        getKey,
        shapeOptions: {
          url: new URL(`/api/catalog/shape/${table}`, location.origin).href,
          columnMapper: snakeCamelMapper(),
          liveSse: true,
          onError() {
            // The snapshot query takes over if the stream fails.
          },
        },
      }),
      persistence,
      schemaVersion: catalogSchemaVersions[table],
      initialRender: {strategy: 'network-first', networkTimeoutMs: 0},
    });

    return createCollection<Row, string | number, Utils>(collectionOptions);
  }

  return {
    places: sync('places', row => row.id),
    tags: sync('tags', row => row.id),
    namespaces: sync('namespaces', row => row.id),
    placeTags: sync('place_tags', row => `${row.placeId}:${row.tagId}`),
    sources: sync('sources', row => row.id),
    placeSources: sync('place_sources', row => `${row.placeId}:${row.sourceId}`),
    users: sync('users', row => row.id),
    placeSaves: sync('place_saves', row => `${row.placeId}:${row.userId}`),
  };
}

export function useCatalog() {
  const [collection, setCollection] = useState<CatalogCollections | null>();

  useEffect(() => {
    void openCatalog().then(setCollection, () => setCollection(null));
  }, []);

  const places = useLiveQuery(() => collection?.places);
  const tags = useLiveQuery(() => collection?.tags);
  const namespaces = useLiveQuery(() => collection?.namespaces);

  // Only assignment fields affect the catalog. Sync metadata changes on acknowledgment.
  const placeTags = useLiveQuery(q =>
    collection
      ? q.from({link: collection.placeTags}).select(({link}) => ({
          placeId: link.placeId,
          tagId: link.tagId,
          note: link.note,
        }))
      : undefined,
  );
  const sources = useLiveQuery(() => collection?.sources);
  const placeSources = useLiveQuery(() => collection?.placeSources);
  const users = useLiveQuery(() => collection?.users);
  const placeSaves = useLiveQuery(() => collection?.placeSaves);
  const live = [
    places,
    tags,
    namespaces,
    placeTags,
    sources,
    placeSources,
    users,
    placeSaves,
  ];
  const liveCatalog = useCatalogPlaces({
    places: useCatalogRows(tables.places.element, places.data),
    tags: useCatalogRows(tables.tags.element, tags.data),
    namespaces: useCatalogRows(tables.namespaces.element, namespaces.data),
    place_tags: useCatalogRows(tables.place_tags.element, placeTags.data),
    sources: useCatalogRows(tables.sources.element, sources.data),
    place_sources: useCatalogRows(tables.place_sources.element, placeSources.data),
    users: useCatalogRows(tables.users.element, users.data),
    place_saves: useCatalogRows(tables.place_saves.element, placeSaves.data),
  });
  const needsSnapshot =
    collection === null ||
    !liveCatalog ||
    live.some(query => query.isLoadingError || query.isSyncError);
  const snapshot = useQuery({
    queryKey: catalogKey,
    enabled: needsSnapshot,
    queryFn: async ({signal}) => {
      const response = await fetch('/api/catalog', {signal});

      if (!response.ok) {
        throw new Error('The saved places catalog is unavailable.');
      }

      return catalogSnapshot.parse(await response.json());
    },
  });
  const fallback = useCatalogPlaces(snapshot.data);
  const catalog = (needsSnapshot ? fallback : null) ?? liveCatalog ?? emptyResult;
  const data = useMemo(
    () => ({...catalog, tagCounts: countPlaceTags(catalog.places.values())}),
    [catalog],
  );
  const isReady =
    (places.isEnabled && places.isReady) || (needsSnapshot && snapshot.isSuccess);
  const readyToRefresh = needsSnapshot
    ? snapshot.isSuccess
    : live.every(query => query.isEnabled && query.isReady);

  useRefreshSearch(catalog.places, readyToRefresh);

  return {
    data,
    collections: needsSnapshot ? null : (collection ?? null),
    isReady,
    error: needsSnapshot ? snapshot.error : null,
    retry: snapshot.refetch,
  };
}

function useRefreshSearch(rows: PlacesById, readyToRefresh: boolean) {
  const queryClient = useQueryClient();
  const previousRows = useRef<PlacesById | null>(null);

  // Search runs on the server, so wait for optimistic edits to commit.
  const pending = useIsMutating({mutationKey: catalogKey});

  useEffect(() => {
    if (pending || !readyToRefresh || previousRows.current === rows) {
      return;
    }

    if (previousRows.current) {
      void queryClient.invalidateQueries({queryKey: rpc.places.searchMap.key()});
    }

    previousRows.current = rows;
  }, [pending, readyToRefresh, queryClient, rows]);
}

export function useCatalogMutation<Table extends keyof CatalogCollections, Input>(
  placeId: string,
  action: CatalogMutation<Table, Input>,
) {
  const queryClient = useQueryClient();
  const collections = useContext(CatalogCollectionsContext);

  return useMutation({
    mutationKey: [...catalogKey, action.table],
    scope: {id: `place-${placeId}`},
    mutationFn: (input: Input) =>
      runCatalogMutation(collections?.[action.table], action, input),
    onSuccess: status => {
      if (status !== 'synced') {
        return queryClient.invalidateQueries({queryKey: catalogKey});
      }
    },
  });
}

function timestamp(value: string) {
  return value
    .replace(' ', 'T')
    .replace(/(\.\d{3})\d+/, '$1')
    .replace(/([+-]\d{2})$/, '$1:00');
}

type CatalogRows = Omit<CatalogSnapshot, 'place_tags' | 'places'>;
type PlaceRow = CatalogSnapshot['places'][number];

const emptyResult = {
  places: new Map<string, Place>(),
  tags: [],
  namespaces: [],
};

// TanStack DB preserves unchanged row identities across edits and table hydration.
export function createTableReader<Input extends object, Row extends object>(
  schema: ZodType<Row, Input>,
) {
  const validated = new WeakMap<Input, Row>();

  return (rows: Input[] = []) => {
    const result: Row[] = [];

    for (const row of rows) {
      const cached = validated.get(row);

      if (cached) {
        result.push(cached);
        continue;
      }

      const parsed = schema.safeParse(row);

      if (!parsed.success) {
        return null;
      }

      validated.set(row, parsed.data);
      result.push(parsed.data);
    }

    return result;
  };
}

function useCatalogRows<Input extends object, Row extends object>(
  schema: ZodType<Row, Input>,
  rows: Array<NoInfer<Input>> | undefined,
) {
  const read = useMemo(() => createTableReader(schema), [schema]);
  return useMemo(() => read(rows), [read, rows]);
}

type CatalogTables = {[K in keyof CatalogSnapshot]: CatalogSnapshot[K] | null};

function useCatalogPlaces(tables: CatalogTables | undefined) {
  const {
    places,
    tags,
    namespaces,
    place_tags,
    sources,
    place_sources,
    users,
    place_saves,
  } = tables ?? {};

  const read = useMemo(() => {
    if (!tags || !namespaces || !sources || !place_sources || !users || !place_saves) {
      return null;
    }

    return createCatalogReader({
      tags,
      namespaces,
      sources,
      place_sources,
      users,
      place_saves,
    });
  }, [tags, namespaces, sources, place_sources, users, place_saves]);

  return useMemo(
    () => places && place_tags && read?.(places, place_tags),
    [read, places, place_tags],
  );
}

export function createCatalogReader(rows: CatalogRows) {
  const tags = rows.tags
    .filter(tag => !tag.archived)
    .toSorted((a, b) => a.name.localeCompare(b.name));
  const tagsById = new Map(tags.map(tag => [tag.id, tag]));
  const sourcesById = new Map(rows.sources.map(source => [source.id, source]));
  const placeSources = Map.groupBy(rows.place_sources, link => link.placeId);
  const users = new Map(rows.users.map(user => [user.id, user]));
  const placeSaves = Map.groupBy(rows.place_saves, save => save.placeId);
  const cache = new WeakMap<
    PlaceRow,
    {place: Place; links: CatalogSnapshot['place_tags']}
  >();

  function joinPlace(
    place: PlaceRow,
    coordinates: Point,
    tagLinks: CatalogSnapshot['place_tags'],
  ): Place {
    const saves = placeSaves.get(place.id) ?? [];
    const sourceLinks = placeSources.get(place.id) ?? [];
    return {
      ...place,
      coordinates,
      createdAt: timestamp(place.createdAt),
      tags: tagLinks.flatMap(({tagId, note}) => {
        const tag = tagsById.get(tagId);
        return tag ? [{...tag, note}] : [];
      }),
      savedBy: saves
        .flatMap(({userId, savedAt}) => {
          const user = users.get(userId);
          return user
            ? [{userId, username: user.username, savedAt: timestamp(savedAt)}]
            : [];
        })
        .toSorted(
          (a, b) =>
            Date.parse(a.savedAt) - Date.parse(b.savedAt) ||
            a.userId.localeCompare(b.userId),
        ),
      sources: sourceLinks
        .toSorted(
          (a, b) =>
            Date.parse(timestamp(b.createdAt)) - Date.parse(timestamp(a.createdAt)) ||
            b.sourceId.localeCompare(a.sourceId),
        )
        .flatMap(({sourceId, description}) => {
          const source = sourcesById.get(sourceId);
          return source
            ? {...source, description: description || source.description}
            : [];
        }),
    };
  }

  return (input: PlaceRow[], links: CatalogSnapshot['place_tags']) => {
    const grouped = Map.groupBy(links, link => link.placeId);
    const places = new Map<string, Place>();

    for (const place of input) {
      const previous = cache.get(place);
      const next = grouped.get(place.id) ?? [];

      if (
        previous &&
        previous.links.length === next.length &&
        next.every(
          ({tagId, note}, i) =>
            previous.links[i]?.tagId === tagId && previous.links[i]?.note === note,
        )
      ) {
        places.set(place.id, previous.place);
        continue;
      }

      const coordinates = decodeCatalogCoordinates(place.coordinates);

      if (!coordinates) {
        continue;
      }

      const result = joinPlace(place, coordinates, next);
      cache.set(place, {place: result, links: next});
      places.set(place.id, result);
    }

    return {places, tags, namespaces: rows.namespaces};
  };
}
