import {layerName, type Layer} from '@places/common/layers';
import type {SQL} from 'drizzle-orm';
import type {PgBoss} from 'pg-boss';
import {z} from 'zod';

import {setTimeout as delay} from 'node:timers/promises';

import type {Context} from '../context.ts';
import {layerTiles} from '../db/schema.ts';
import {
  isFresh,
  matchingTiles,
  refreshTile,
  tileKey,
  tileMatch,
  tileSchema,
} from '../services/layers.ts';

import {registerWorker} from './worker.ts';

export const layerQueue = 'layer-fetch';
const payload = z.object({tile: tileSchema, force: z.boolean()});

export async function queueLayerTiles(
  {db, jobs}: Pick<Context, 'db' | 'jobs'>,
  predicate: SQL | undefined,
  {layer, force, dryRun}: {layer?: Layer; force: boolean; dryRun: boolean},
) {
  const selected = layer ? [layer] : layerName.options;
  const groups = await Promise.all(
    selected.map(name => matchingTiles(db, predicate, name)),
  );
  const tiles = groups.flat();
  const summary = {
    // Each layer covers the same set of places at its own zoom.
    matched: groups[0]?.reduce((sum, tile) => sum + tile.priority, 0) ?? 0,
    tiles: tiles.length,
    fresh: tiles.filter(tile => tile.fresh).length,
  };
  const batch = tiles
    .filter(tile => force || !tile.fresh)
    .map(({tile, priority}) => ({
      data: {tile, force},
      singletonKey: tileKey(tile),
      priority,
    }));

  if (!batch.length) {
    return {...summary, alreadyQueued: 0, queued: 0, wouldQueue: 0};
  }

  if (dryRun) {
    const existing = await jobs.findJobs(layerQueue);
    const pending = new Set(
      existing
        .filter(job => ['created', 'retry', 'active'].includes(job.state))
        .map(job => job.singletonKey),
    );
    const alreadyQueued = batch.filter(job => pending.has(job.singletonKey)).length;
    return {
      ...summary,
      alreadyQueued,
      queued: 0,
      wouldQueue: batch.length - alreadyQueued,
    };
  }

  const ids = await jobs.insert(layerQueue, batch, {returnId: true});
  // pg-boss returns null when every singleton key conflicts.
  const queued = ids?.length ?? 0;

  return {
    ...summary,
    alreadyQueued: batch.length - queued,
    queued,
    wouldQueue: 0,
  };
}

export function registerLayerWorker(
  jobs: PgBoss,
  context: Pick<Context, 'db' | 'config'>,
) {
  return registerWorker(jobs, layerQueue, {batchSize: 1, concurrency: 1}, async data => {
    const {tile, force} = payload.parse(data);
    // The map can warm a queued tile before the worker reaches it.
    if (!force) {
      const [cached] = await context.db
        .select({fetchedAt: layerTiles.fetchedAt})
        .from(layerTiles)
        .where(tileMatch(tile));

      if (cached && isFresh(tile.layer, cached.fetchedAt)) {
        return;
      }
    }

    try {
      await refreshTile(context, tile);
    } finally {
      await delay(10_000);
    }
  });
}
