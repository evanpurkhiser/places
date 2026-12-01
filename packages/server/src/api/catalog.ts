import {
  catalogNamespace,
  catalogPlace,
  catalogPlaceSave,
  catalogPlaceSource,
  catalogPlaceTag,
  catalogSource,
  catalogTag,
  catalogUser,
} from '@places/common/contract/catalog';
import {getTableColumns, getTableName, isNull} from 'drizzle-orm';
import type {PgTable} from 'drizzle-orm/pg-core';
import {Hono} from 'hono';

import type {RequestContext} from '../context.ts';
import {
  namespaces,
  places,
  placeSaves,
  placeSources,
  placeTags,
  sources,
  tags,
  users,
} from '../db/schema.ts';

function shape<Table extends PgTable>(
  table: Table,
  keys: Array<keyof Table['_']['columns'] & string>,
) {
  const columns = getTableColumns(table);
  const fields = Object.fromEntries(keys.map(key => [key, columns[key]]));
  return {
    table,
    fields,
    columns: Object.values(fields)
      .map(column => column.name)
      .join(','),
  };
}

const shapes = {
  places: shape(places, catalogPlace.keyof().options),
  tags: shape(tags, catalogTag.keyof().options),
  namespaces: shape(namespaces, catalogNamespace.keyof().options),
  place_tags: shape(placeTags, catalogPlaceTag.keyof().options),
  sources: shape(sources, catalogSource.keyof().options),
  place_sources: shape(placeSources, catalogPlaceSource.keyof().options),
  users: shape(users, catalogUser.keyof().options),
  place_saves: shape(placeSaves, catalogPlaceSave.keyof().options),
};

export const catalogApi = new Hono<{Variables: RequestContext}>();

catalogApi.get('/', async c => {
  const rows = await c.var.db.transaction(
    async tx => {
      const tableReads = Object.entries(shapes).map(
        async ([key, {table, fields}]) =>
          [
            key,
            await tx
              .select(fields)
              .from(table)
              .where(table === places ? isNull(places.deletedAt) : undefined),
          ] as const,
      );

      return Object.fromEntries(await Promise.all(tableReads));
    },
    {accessMode: 'read only', isolationLevel: 'repeatable read'},
  );

  c.header('Cache-Control', 'private, no-store');
  return c.json(rows);
});

catalogApi.get('/shape/:table', async c => {
  const catalog = c.var.config.catalog;
  const shape = Object.entries(shapes).find(([key]) => key === c.req.param('table'))?.[1];

  if (!catalog || !shape) {
    return c.notFound();
  }

  const upstream = new URL('/v1/shape', catalog.electricUrl);

  for (const key of [
    'offset',
    'handle',
    'cursor',
    'expired_handle',
    'live',
    'live_sse',
    'log',
  ]) {
    const value = c.req.query(key);

    if (value !== undefined) {
      upstream.searchParams.set(key, value);
    }
  }

  upstream.searchParams.set('table', getTableName(shape.table));
  upstream.searchParams.set('columns', shape.columns);

  if (shape.table === places) {
    upstream.searchParams.set('where', `${places.deletedAt.name} IS NULL`);
  }

  if (catalog.electricSecret) {
    upstream.searchParams.set('secret', catalog.electricSecret);
  }

  try {
    const response = await fetch(upstream, {
      signal: c.req.raw.signal,
      redirect: 'manual',
    });
    const headers = new Headers({'Cache-Control': 'private, no-store'});

    for (const [key, value] of response.headers) {
      if (
        key.startsWith('electric-') ||
        key === 'content-type' ||
        key === 'retry-after'
      ) {
        headers.set(key, value);
      }
    }

    if (headers.get('content-type')?.startsWith('text/event-stream')) {
      headers.set('X-Accel-Buffering', 'no');
    }

    if (response.status === 409) {
      // The client can retry against this same proxy with the returned shape handle.
      headers.set('location', c.req.path);
    }

    return new Response(response.body, {status: response.status, headers});
  } catch {
    return c.json({message: 'Catalog sync is unavailable.'}, 502);
  }
});
