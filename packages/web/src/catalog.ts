import {createContext, useEffect, useMemo, useRef, useState} from 'react';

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
import {useQuery, useQueryClient, type QueryClient} from '@tanstack/react-query';

import {decodeCatalogCoordinates} from './catalog-geography.ts';
import {rpc} from './rpc.ts';
import {applyTagEdits, type TagEdit} from './tag-edits.ts';

const relatedTables = catalogSnapshot.omit({places: true});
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

const emptyCatalog: CatalogSnapshot = {
  places: [],
  tags: [],
  namespaces: [],
  place_tags: [],
  sources: [],
  place_sources: [],
  users: [],
  place_saves: [],
};

export const CatalogTagsContext = createContext<CatalogTag[]>([]);

export const TagEditsContext = createContext<React.Dispatch<
  React.SetStateAction<TagEdit[]>
> | null>(null);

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

function useTagEdits(places: Map<string, Place>) {
  const [edits, setEdits] = useState<TagEdit[]>([]);
  const editedPlaces = useMemo(() => {
    if (!edits.length) {
      return places;
    }

    const result = new Map(places);

    for (const [id, changes] of Map.groupBy(edits, edit => edit.placeId)) {
      const place = result.get(id);

      if (place) {
        result.set(id, {...place, tags: applyTagEdits(place.tags, changes)});
      }
    }

    return result;
  }, [places, edits]);

  // The live stream can lag behind a successful RPC.
  const [previous, setPrevious] = useState(places);

  if (previous !== places) {
    setPrevious(places);
    setEdits(current =>
      current.length
        ? current.filter((edit, index) => {
            // An opposite edit may already be queued behind this one.
            if (
              current.findIndex(
                item => item.placeId === edit.placeId && item.tag.id === edit.tag.id,
              ) !== index
            ) {
              return true;
            }

            const place = places.get(edit.placeId);
            return (
              place && place.tags.some(tag => tag.id === edit.tag.id) !== edit.assigned
            );
          })
        : current,
    );
  }

  return {editedPlaces, setEdits};
}

export function useCatalog() {
  const [collection, setCollection] = useState<Awaited<
    ReturnType<typeof openCatalog>
  > | null>();
  const queryClient = useQueryClient();
  const previousRows = useRef<CatalogSnapshot | null>(null);

  useEffect(() => {
    void openCatalog().then(setCollection, () => setCollection(null));
  }, []);

  const places = useLiveQuery(() => collection?.places);
  const tags = useLiveQuery(() => collection?.tags);
  const namespaces = useLiveQuery(() => collection?.namespaces);
  const placeTags = useLiveQuery(() => collection?.placeTags);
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
  // The other tables hydrate independently and can change while places stay the same.
  const placeRows = useMemo(
    () => catalogSnapshot.shape.places.safeParse(places.data ?? emptyCatalog.places),
    [places.data],
  );
  const relatedRows = useMemo(
    () =>
      relatedTables.safeParse({
        tags: tags.data ?? emptyCatalog.tags,
        namespaces: namespaces.data ?? emptyCatalog.namespaces,
        place_tags: placeTags.data ?? emptyCatalog.place_tags,
        sources: sources.data ?? emptyCatalog.sources,
        place_sources: placeSources.data ?? emptyCatalog.place_sources,
        users: users.data ?? emptyCatalog.users,
        place_saves: placeSaves.data ?? emptyCatalog.place_saves,
      }),
    [
      tags.data,
      namespaces.data,
      placeTags.data,
      sources.data,
      placeSources.data,
      users.data,
      placeSaves.data,
    ],
  );
  const liveRows = useMemo(
    () =>
      placeRows.success && relatedRows.success
        ? {places: placeRows.data, ...relatedRows.data}
        : null,
    [placeRows, relatedRows],
  );
  const needsSnapshot =
    collection === null ||
    !liveRows ||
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
  const rows = (needsSnapshot ? snapshot.data : undefined) ?? liveRows ?? emptyCatalog;
  const catalog = useMemo(() => readCatalog(rows), [rows]);
  const {editedPlaces, setEdits} = useTagEdits(catalog.places);
  const isReady =
    (places.isEnabled && places.isReady) || (needsSnapshot && snapshot.isSuccess);
  const readyToRefresh = needsSnapshot
    ? snapshot.isSuccess
    : live.every(query => query.isEnabled && query.isReady);

  useEffect(() => {
    if (!readyToRefresh || previousRows.current === rows) {
      return;
    }

    if (previousRows.current) {
      void queryClient.invalidateQueries({queryKey: rpc.places.searchMap.key()});
    }

    previousRows.current = rows;
  }, [readyToRefresh, queryClient, rows]);

  return {
    ...catalog,
    places: editedPlaces,
    setEdits,
    isReady,
    error: needsSnapshot ? snapshot.error : null,
    retry: snapshot.refetch,
  };
}

export function refreshCatalogSnapshot(queryClient: QueryClient) {
  return queryClient.invalidateQueries({queryKey: catalogKey});
}

function timestamp(value: string) {
  return value
    .replace(' ', 'T')
    .replace(/(\.\d{3})\d+/, '$1')
    .replace(/([+-]\d{2})$/, '$1:00');
}

function readCatalog(rows: CatalogSnapshot) {
  const tags = rows.tags
    .filter(tag => !tag.archived)
    .toSorted((a, b) => a.name.localeCompare(b.name));
  const tagsById = new Map(tags.map(tag => [tag.id, tag]));
  const sourcesById = new Map(rows.sources.map(source => [source.id, source]));
  const placeTags = Map.groupBy(rows.place_tags, link => link.placeId);
  const placeSources = Map.groupBy(rows.place_sources, link => link.placeId);
  const users = new Map(rows.users.map(user => [user.id, user]));
  const placeSaves = Map.groupBy(rows.place_saves, save => save.placeId);
  const places = new Map<string, Place>();

  for (const place of rows.places) {
    const coordinates = decodeCatalogCoordinates(place.coordinates);

    if (!coordinates) {
      continue;
    }

    const tagLinks = placeTags.get(place.id) ?? [];
    const saves = placeSaves.get(place.id) ?? [];
    const sourceLinks = placeSources.get(place.id) ?? [];
    places.set(place.id, {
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
    });
  }

  return {places, tags, namespaces: rows.namespaces};
}
