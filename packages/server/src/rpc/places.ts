import {implement, ORPCError} from '@orpc/server';
import {contract} from '@places/common/contract';
import {
  type PlaceSearchInput,
  type PlaceSort,
  placeSource,
} from '@places/common/contract/place';
import type {Point} from '@places/common/filter-engine/values/geographic-point';
import {getMapLink} from '@places/common/map-url';
import {SearchError} from '@places/common/search';
import {and, asc, desc, eq, getTableColumns, inArray, isNull, or, sql} from 'drizzle-orm';
import {z} from 'zod';

import type {Context, RequestContext} from '../context.ts';
import type {Database} from '../db/index.ts';
import {
  places,
  placeSaves,
  placeSources,
  placeTags,
  sources,
  tags,
  users,
} from '../db/schema.ts';
import {geographyPoint} from '../filter-engine/geography.ts';
import {preparePlaceQuery} from '../filter-engine/index.ts';
import {groupPlaceAnnotations} from '../filter-engine/styles.ts';
import {enqueueImport, getImportStatus, listImportStatuses} from '../importers/index.ts';
import {syncQueue, syncPayload} from '../jobs/gmaps-sync.ts';

import {rethrowGoogleError} from './google-errors.ts';
import {rethrowImportError} from './import-errors.ts';

const api = implement(contract.places).$context<RequestContext>();

// Electric identifies commits by the 32-bit PostgreSQL xid.
const txid = sql`pg_current_xact_id()::xid::text`.mapWith(Number);

export const placeRouter = api.router({
  update: api.update.handler(async ({input, context: {db}, errors}) => {
    const [updated] = await db
      .update(places)
      .set({userNote: input.notes === '' ? null : input.notes})
      .where(and(eq(places.id, input.id), isNull(places.deletedAt)))
      .returning({id: places.id, userNote: places.userNote});

    if (!updated) {
      throw errors.NOT_FOUND();
    }

    return updated;
  }),
  delete: api.delete.handler(async ({input, context: {db}, errors}) => {
    const [deleted] = await db
      .update(places)
      .set({deletedAt: sql`now()`})
      .where(and(eq(places.id, input.id), isNull(places.deletedAt)))
      .returning({id: places.id});

    if (!deleted) {
      throw errors.NOT_FOUND();
    }

    return deleted;
  }),
  searchGoogle: api.searchGoogle.handler(async ({input, context: {google}}) => {
    const results = await google.search(input.query, 10).catch(rethrowGoogleError);

    return results.map(result => ({
      input: `gmaps:${result.id}`,
      name: result.displayName.text,
      formattedAddress: result.formattedAddress,
      googleMapsUrl: result.googleMapsUri,
      primaryTypeDisplayName: result.primaryTypeDisplayName?.text || null,
    }));
  }),
  tag: api.tag.handler(({input, context: {db}}) =>
    db.transaction(async tx => {
      const tagId = await resolvePlaceTag(tx, input.placeId, input.tag);
      const [assignment] = await tx
        .insert(placeTags)
        .values({
          placeId: input.placeId,
          tagId,
          note: input.notes === '' ? null : input.notes,
        })
        .onConflictDoUpdate({
          target: [placeTags.placeId, placeTags.tagId],
          set:
            input.notes === undefined
              ? {tagId}
              : {note: input.notes === '' ? null : input.notes},
        })
        .returning({...getTableColumns(placeTags), txid});

      return assignment!;
    }),
  ),
  untag: api.untag.handler(({input, context: {db}}) =>
    db.transaction(async tx => {
      const tagId = await resolvePlaceTag(tx, input.placeId, input.tag);
      const [removed] = await tx
        .delete(placeTags)
        .where(and(eq(placeTags.placeId, input.placeId), eq(placeTags.tagId, tagId)))
        .returning({txid});

      return {
        placeId: input.placeId,
        tagId,
        removed: Boolean(removed),
        txid: removed?.txid ?? null,
      };
    }),
  ),
  list: api.list.handler(async ({input, context}) => {
    const {db} = context;
    const {where, orderBy} = await orderedPlaceQuery(context, input);
    const rows = await db
      .select({
        ...getTableColumns(places),
        latitude: sql<number>`ST_Y(${places.coordinates}::geometry)`,
        longitude: sql<number>`ST_X(${places.coordinates}::geometry)`,
      })
      .from(places)
      .where(where)
      .orderBy(...orderBy);

    if (!rows.length) {
      return [];
    }

    const placeIds = rows.map(place => place.id);
    const assignments = await db
      .select({...getTableColumns(placeTags), tag: getTableColumns(tags)})
      .from(placeTags)
      .innerJoin(tags, eq(placeTags.tagId, tags.id))
      .where(and(eq(tags.archived, false), inArray(placeTags.placeId, placeIds)))
      .orderBy(tags.name, tags.id);
    const tagsByPlace = Map.groupBy(assignments, assignment => assignment.placeId);
    const sourceAssignments = await db
      .select({...getTableColumns(placeSources), source: getTableColumns(sources)})
      .from(placeSources)
      .innerJoin(sources, eq(placeSources.sourceId, sources.id))
      .where(inArray(placeSources.placeId, placeIds))
      .orderBy(desc(placeSources.createdAt), desc(placeSources.sourceId));
    const sourcesByPlace = Map.groupBy(
      sourceAssignments,
      assignment => assignment.placeId,
    );

    const saves = await db
      .select({
        ...getTableColumns(placeSaves),
        username: users.username,
      })
      .from(placeSaves)
      .innerJoin(users, eq(placeSaves.userId, users.id))
      .where(inArray(placeSaves.placeId, placeIds))
      .orderBy(placeSaves.savedAt, placeSaves.userId);
    const savesByPlace = Map.groupBy(saves, save => save.placeId);

    return rows.map(({latitude, longitude, ...place}) => {
      const assignments = sourcesByPlace.get(place.id) ?? [];

      return {
        ...place,
        coordinates: {latitude, longitude},
        savedBy:
          savesByPlace.get(place.id)?.map(({userId, username, savedAt}) => ({
            userId,
            username,
            savedAt,
          })) ?? [],
        tags: tagsByPlace.get(place.id) ?? [],
        sources: assignments.map(assignment => ({
          ...assignment,
          data: placeSource.shape.data.parse(assignment.data),
        })),
      };
    });
  }),
  searchMap: api.searchMap.handler(async ({input, context}) => {
    const {where, orderBy, placeStyle, overlay} = await orderedPlaceQuery(
      context,
      input,
      {
        includeMap: true,
      },
    );
    const rows = await context.db
      .select({id: places.id, ...(placeStyle ? {style: placeStyle} : {})})
      .from(places)
      .where(where)
      .orderBy(...orderBy);

    return {
      overlay,
      ids: rows.map(row => row.id),
      annotations: placeStyle ? groupPlaceAnnotations(rows) : [],
    };
  }),
  getLink: api.getLink.handler(({input, context}) => ({
    url: getMapLink(context.config.server.publicUrl, input),
  })),
  searchIds: api.searchIds.handler(async ({input, context}) => {
    const {where, orderBy} = await orderedPlaceQuery(context, input);
    const rows = await context.db
      .select({id: places.id})
      .from(places)
      .where(where)
      .orderBy(...orderBy);
    return rows.map(({id}) => id);
  }),
  sync: api.sync.handler(async ({input, context}) => {
    const {db, jobs, config} = context;
    const {predicate} = await queryPredicate(context, input);

    if (!config.google.apiKey) {
      throw new ORPCError('SERVICE_UNAVAILABLE', {
        message: 'Configure google.apiKey to sync places.',
      });
    }

    const matches = await db
      .select({id: places.id})
      .from(places)
      .where(predicate)
      .orderBy(places.id);

    if (!matches.length) {
      return {matched: 0, queued: 0, alreadyQueued: 0, jobIds: []};
    }

    const jobIds = await jobs.insert(
      syncQueue,
      matches.map(({id}) => ({
        data: {placeId: id},
        singletonKey: id,
      })),
      {returnId: true},
    );

    if (!jobIds) {
      throw new ORPCError('SERVICE_UNAVAILABLE', {message: 'Could not queue sync jobs.'});
    }

    return {
      matched: matches.length,
      queued: jobIds.length,
      alreadyQueued: matches.length - jobIds.length,
      jobIds,
    };
  }),
  syncStatus: api.syncStatus.handler(async ({input, context: {jobs}}) => {
    const job = await jobs.getJobById(syncQueue, input.jobId);

    if (!job) {
      throw new ORPCError('NOT_FOUND', {message: 'Sync not found or expired.'});
    }

    const {placeId} = syncPayload.parse(job.data);
    const result =
      job.state === 'completed'
        ? z
            .object({status: z.enum(['updated', 'unchanged', 'missing', 'superseded'])})
            .parse(job.output).status
        : null;

    return {
      jobId: job.id,
      placeId,
      state: job.state,
      result,
      error:
        job.state === 'failed' || job.state === 'retry'
          ? 'Sync failed. Check the provider configuration and retry.'
          : null,
    };
  }),
  import: api.import.handler(({input, context}) =>
    enqueueImport(input.input, context, input.tags, input.notes).catch(
      rethrowImportError,
    ),
  ),
  getImportRun: api.getImportRun.handler(({input, context}) =>
    getImportStatus(input.jobId, context).catch(rethrowImportError),
  ),
  listImportRuns: api.listImportRuns.handler(({input, context}) =>
    listImportStatuses(context, input.limit),
  ),
});

const latestRecommendation = sql<Date | null>`(
  select max(${placeSources.createdAt})
  from ${placeSources}
  where ${placeSources.placeId} = ${places.id}
)`;

function placeOrder(sort: PlaceSort, referencePoint?: Point) {
  const explicitDirection = sort.endsWith('-asc')
    ? 'asc'
    : sort.endsWith('-desc')
      ? 'desc'
      : undefined;
  const field = sort.replace(/-(asc|desc)$/, '');
  const direction =
    explicitDirection ?? (field === 'name' || field === 'distance' ? 'asc' : 'desc');
  const order = direction === 'asc' ? asc : desc;

  if (field === 'distance') {
    if (!referencePoint) {
      throw new Error('Distance sorting requires a reference location');
    }

    return [
      order(sql`ST_Distance(${places.coordinates}, ${geographyPoint(referencePoint)})`),
      asc(places.name),
      asc(places.id),
    ];
  }

  if (field === 'name') {
    return [order(places.name), order(places.id)];
  }

  if (field === 'recently-recommended') {
    return [
      sql`${order(latestRecommendation)} nulls last`,
      order(sql`case when ${latestRecommendation} is null then ${places.createdAt} end`),
      asc(places.name),
      asc(places.id),
    ];
  }

  return [order(places.createdAt), asc(places.name), asc(places.id)];
}

async function resolvePlaceTag(
  db: Pick<Database, 'select'>,
  placeId: string,
  nameOrId: string,
) {
  // Keep the place active and the tag present until the assignment commits.
  const [place] = await db
    .select({id: places.id})
    .from(places)
    .where(and(eq(places.id, placeId), isNull(places.deletedAt)))
    .for('share');

  if (!place) {
    throw new ORPCError('NOT_FOUND', {message: `Place not found: ${placeId}`});
  }

  const tagMatch = or(
    eq(tags.name, nameOrId),
    z.uuid().safeParse(nameOrId).success ? eq(tags.id, nameOrId) : undefined,
  );

  const matches = await db
    .select({id: tags.id})
    .from(tags)
    .where(tagMatch)
    .for('key share');
  const tag = matches.find(({id}) => id === nameOrId) ?? matches[0];

  if (!tag) {
    throw new ORPCError('NOT_FOUND', {message: `Tag not found: ${nameOrId}`});
  }

  return tag.id;
}

async function orderedPlaceQuery(
  context: Pick<Context, 'db' | 'google'>,
  input: PlaceSearchInput | undefined,
  options?: {includeMap: boolean},
) {
  const {predicate, referencePoint, placeStyle, overlay} = await queryPredicate(
    context,
    input,
    options,
  );
  return {
    placeStyle,
    overlay,
    where: predicate,
    orderBy: placeOrder(input?.sort ?? 'recently-saved', referencePoint),
  };
}

async function queryPredicate(
  context: Pick<Context, 'db' | 'google'>,
  input: Pick<PlaceSearchInput, 'query' | 'referenceLocation'> | undefined,
  options?: {includeMap: boolean},
) {
  const {predicate, referencePoint, placeStyle, overlay} = await preparePlaceQuery(
    input?.query ?? '',
    {
      ...context,
      referenceLocation: input?.referenceLocation,
      ...options,
    },
  ).catch(error => {
    if (error instanceof SearchError) {
      throw new ORPCError('BAD_REQUEST', {
        message: error.message,
        data: {diagnostics: error.diagnostics},
      });
    }

    rethrowGoogleError(error);
  });

  return {
    placeStyle,
    overlay,
    predicate: and(isNull(places.deletedAt), predicate),
    referencePoint,
  };
}
