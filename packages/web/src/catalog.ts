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
import {createCollection, useLiveQuery, type Collection} from '@tanstack/react-db';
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

export const CatalogTagsContext = createContext<CatalogTag[]>([]);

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

  const live = useLiveCatalog(collection);
  const needsSnapshot = collection === null || !live.catalog || live.hasError;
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
  const catalog = (needsSnapshot ? fallback : null) ?? live.catalog ?? emptyResult;
  const isReady = live.placesReady || (needsSnapshot && snapshot.isSuccess);
  const readyToRefresh = needsSnapshot ? snapshot.isSuccess : live.ready;

  useRefreshSearch(catalog.places, readyToRefresh);

  return {
    ...catalog,
    collections: needsSnapshot ? null : (collection ?? null),
    isReady,
    error: needsSnapshot ? snapshot.error : null,
    retry: snapshot.refetch,
  };
}

function useRefreshSearch(rows: Map<string, Place>, readyToRefresh: boolean) {
  const queryClient = useQueryClient();
  const previousRows = useRef<Map<string, Place> | null>(null);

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
    onSuccess: collections
      ? undefined
      : () => queryClient.invalidateQueries({queryKey: catalogKey}),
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

function useLiveCatalog(collection: CatalogCollections | null | undefined) {
  const live = {
    places: useCatalogTable(collection?.places, tables.places.element),
    tags: useCatalogTable(collection?.tags, tables.tags.element),
    namespaces: useCatalogTable(collection?.namespaces, tables.namespaces.element),
    place_tags: usePlaceTagRows(collection?.placeTags),
    sources: useCatalogTable(collection?.sources, tables.sources.element),
    place_sources: useCatalogTable(
      collection?.placeSources,
      tables.place_sources.element,
    ),
    users: useCatalogTable(collection?.users, tables.users.element),
    place_saves: useCatalogTable(collection?.placeSaves, tables.place_saves.element),
  };
  const queries = Object.values(live).map(table => table.query);
  const catalog = useCatalogPlaces({
    places: live.places.rows,
    tags: live.tags.rows,
    namespaces: live.namespaces.rows,
    place_tags: live.place_tags.rows,
    sources: live.sources.rows,
    place_sources: live.place_sources.rows,
    users: live.users.rows,
    place_saves: live.place_saves.rows,
  });

  return {
    catalog,
    placesReady: live.places.query.isEnabled && live.places.query.isReady,
    ready: queries.every(query => query.isEnabled && query.isReady),
    hasError: queries.some(query => query.isLoadingError || query.isSyncError),
  };
}

function useCatalogTable<Row extends object>(
  collection: Collection<Row> | undefined,
  schema: ZodType<Row, object>,
) {
  const query = useLiveQuery(() => collection);
  const read = useMemo(() => createTableReader(schema), [schema]);
  const rows = useMemo(() => read(query.data), [read, query.data]);

  return {query, rows};
}

type PlaceTag = CatalogSnapshot['place_tags'][number];

// Zod projects only assignment fields, so sync metadata changes leave the list alone.
function selectPlaceTag({link}: {link: PlaceTag}) {
  return {assignment: tables.place_tags.element.safeParse(link).data ?? null};
}

export function usePlaceTagRows<Row extends PlaceTag, Key extends string | number>(
  collection: Collection<Row, Key> | undefined,
) {
  const query = useLiveQuery({
    queryKey: [...catalogKey, collection?.id ?? null],
    query: q => collection && q.from({link: collection}).fn.select(selectPlaceTag),
  });
  const rows = useMemo(() => {
    const links = query.data?.map(row => row.assignment) ?? [];
    return links.every(link => link !== null) ? links : null;
  }, [query.data]);

  return {query, rows};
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
