import type {PlaceSourceInput} from '@places/common/contract/source';
import {and, eq, sql} from 'drizzle-orm';

import type {Database} from '../db/index.ts';
import {importRuns, places, placeSaves, placeSources, placeTags} from '../db/schema.ts';
import {defaultUserId} from '../db/users.ts';
import type {GooglePlaces} from '../services/google/index.ts';

import type {GoogleTagger} from './google-tags.ts';
import {lockImportSource} from './place-saves.ts';
import type {ImportOptions} from './types.ts';

type ImportAssignment = ImportOptions['tags'][number];

async function findPlace(db: Pick<Database, 'select'>, googlePlaceId: string) {
  const [place] = await db
    .select({id: places.id, deletedAt: places.deletedAt})
    .from(places)
    .where(eq(places.googlePlaceId, googlePlaceId))
    .for('no key update');

  return place;
}

async function savePlace(
  db: Pick<Database, 'select' | 'insert'>,
  googlePlaceId: string,
  details: Awaited<ReturnType<GooglePlaces['getMetadata']>> | undefined,
  notes?: string,
) {
  if (!details) {
    const existing = await findPlace(db, googlePlaceId);

    if (!existing) {
      throw new Error('Place disappeared during import. Retry the import.');
    }

    return {...existing, created: false};
  }

  const [inserted] = await db
    .insert(places)
    .values({
      googlePlaceId: details.id,
      name: details.displayName.text,
      userNote: notes || null,
      formattedAddress: details.formattedAddress,
      timeZone: details.timeZone,
      hoursWeeklyOpen: details.hoursWeeklyOpen,
      businessStatus: details.businessStatus,
      googleMetadata: details.googleMetadata,
      lastSync: new Date(),
      googleMapsUrl: details.googleMapsUri,
      coordinates: `SRID=4326;POINT(${details.location.longitude} ${details.location.latitude})`,
    })
    .onConflictDoNothing({target: places.googlePlaceId})
    .returning({id: places.id, deletedAt: places.deletedAt});

  if (inserted) {
    return {...inserted, created: true};
  }

  const canonical = await findPlace(db, details.id);

  if (!canonical) {
    throw new Error('Place disappeared during import. Retry the import.');
  }

  return {...canonical, created: false};
}

async function hasPlace(db: Database, googlePlaceId: string) {
  const [place] = await db
    .select({id: places.id})
    .from(places)
    .where(eq(places.googlePlaceId, googlePlaceId));
  return Boolean(place);
}

async function preparePlace(
  db: Database,
  google: GooglePlaces,
  id: string,
  tagger?: GoogleTagger,
) {
  if (await hasPlace(db, id)) {
    return {tags: []};
  }

  const details = await google.getMetadata(id);

  if (!tagger || (details.id !== id && (await hasPlace(db, details.id)))) {
    return {details, tags: []};
  }

  return {details, tags: await tagger(details.googleMetadata)};
}

export async function importPlace(
  db: Database,
  google: GooglePlaces,
  googlePlaceId: string,
  tags: ImportAssignment[] = [],
  notes?: string,
  source?: PlaceSourceInput,
  userId?: string,
  tagger?: GoogleTagger,
) {
  // Keep network calls outside the transaction. Only the winning insert applies tags.
  const prepared = await preparePlace(
    db,
    google,
    googlePlaceId,
    source ? undefined : tagger,
  );

  return db.transaction(async tx => {
    const {
      id: placeId,
      created,
      deletedAt,
    } = await savePlace(tx, googlePlaceId, prepared.details, notes);

    // Importing a source can discover several places. Keep deleted places hidden
    // until a direct Google Maps import targets the place for restoration.
    if (deletedAt && source) {
      return {placeIds: []};
    }

    if (deletedAt) {
      await tx.update(places).set({deletedAt: null}).where(eq(places.id, placeId));
    }

    if (source) {
      await lockImportSource(tx, source.sourceId);
    }

    // Repeat Instagram imports link their run even if some places are still pending.
    const sourceRun = source
      ? and(eq(importRuns.sourceId, source.sourceId), eq(importRuns.type, 'instagram'))
      : undefined;
    const sourceUsers = sourceRun
      ? await tx
          .selectDistinct({userId: importRuns.requestedByUserId})
          .from(importRuns)
          .where(sourceRun)
      : [];
    const saverIds = new Set([
      userId ?? defaultUserId(tx),
      ...sourceUsers.map(user => user.userId),
    ]);
    await tx
      .insert(placeSaves)
      .values([...saverIds].map(userId => ({placeId, userId})))
      .onConflictDoNothing();

    if (created) {
      const initial = new Map([...prepared.tags, ...tags].map(tag => [tag.tagId, tag]));
      await applyInitialTags(tx, placeId, [...initial.values()]);
    }

    if (source) {
      await attachSource(tx, placeId, source);
    }

    return {placeIds: [placeId]};
  });
}

/**
 * Apply tag assignments when an import creates a place.
 */
async function applyInitialTags(
  tx: Pick<Database, 'insert'>,
  placeId: string,
  tags: ImportAssignment[],
) {
  const bareTags = tags.filter(({note}) => note === undefined);
  const annotatedTags = tags.filter(({note}) => note !== undefined);

  if (bareTags.length > 0) {
    await tx
      .insert(placeTags)
      .values(bareTags.map(({tagId}) => ({placeId, tagId})))
      .onConflictDoNothing();
  }

  if (annotatedTags.length > 0) {
    const tagAssignments = annotatedTags.map(({tagId, note}) => ({
      placeId,
      tagId,
      note: note === '' ? null : note,
    }));

    await tx
      .insert(placeTags)
      .values(tagAssignments)
      .onConflictDoUpdate({
        target: [placeTags.placeId, placeTags.tagId],
        set: {note: sql`excluded.note`},
      });
  }
}

/**
 * Upsert a recommendation, preserving omitted fields and clearing explicit nulls.
 */
async function attachSource(
  db: Pick<Database, 'insert'>,
  placeId: string,
  source: PlaceSourceInput,
) {
  const {sourceId, description, data} = source;
  const insert = db.insert(placeSources).values({placeId, sourceId, description, data});

  if (description === undefined && data === undefined) {
    await insert.onConflictDoNothing();
    return;
  }

  await insert.onConflictDoUpdate({
    target: [placeSources.placeId, placeSources.sourceId],
    set: {description, data},
  });
}
