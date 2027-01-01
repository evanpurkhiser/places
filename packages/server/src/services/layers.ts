import {layerName, layerZoom} from '@places/common/layers';
import {and, eq, sql} from 'drizzle-orm';
import {z} from 'zod';

import type {Context} from '../context.ts';
import {layerTiles} from '../db/schema.ts';

import {transitData} from './layers/transit.ts';

const layers = {
  transit: {lifetime: 30 * 24 * 60 * 60 * 1000, data: transitData},
};

const coordinate = z.int().nonnegative();

export const tileSchema = z
  .object({
    layer: layerName,
    z: coordinate,
    x: coordinate,
    y: coordinate,
  })
  .refine(({layer, z, x, y}) => z === layerZoom[layer] && x < 2 ** z && y < 2 ** z);

export type Tile = z.infer<typeof tileSchema>;
type TileContext = Pick<Context, 'db' | 'config'>;

export function tileKey({layer, z, x, y}: Tile) {
  return `${layer}/${z}/${x}/${y}`;
}

export function tileMatch({layer, z, x, y}: Tile) {
  return and(
    eq(layerTiles.layer, layer),
    eq(layerTiles.z, z),
    eq(layerTiles.x, x),
    eq(layerTiles.y, y),
  );
}

export function isFresh(layer: Tile['layer'], fetchedAt: Date | null) {
  return fetchedAt !== null && Date.now() - fetchedAt.getTime() < layers[layer].lifetime;
}

export async function refreshTile({db, config}: TileContext, tile: Tile) {
  const data = await layers[tile.layer].data(config, tile);
  const [stored] = await db
    .insert(layerTiles)
    .values({...tile, data})
    .onConflictDoUpdate({
      target: [layerTiles.layer, layerTiles.z, layerTiles.x, layerTiles.y],
      set: {data: sql`excluded.data`, fetchedAt: sql`now()`},
    })
    .returning({data: layerTiles.data});

  return stored!.data;
}

export function createLayerService(context: TileContext) {
  const pending = new Map<string, Promise<Buffer>>();
  let ready: Promise<Buffer | void> = Promise.resolve();

  async function getTile(tile: Tile) {
    const [cached] = await context.db.select().from(layerTiles).where(tileMatch(tile));

    if (cached && isFresh(tile.layer, cached.fetchedAt)) {
      return cached.data;
    }

    const key = tileKey(tile);
    const existing = pending.get(key);

    if (existing) {
      return cached?.data ?? existing;
    }

    // Serialize cold loads to avoid bursts of requests to upstream services.
    const request = ready
      .then(() => refreshTile(context, tile))
      .finally(() => pending.delete(key));
    ready = request.catch(() => console.warn('Layer tile refresh failed', key));
    pending.set(key, request);

    return cached?.data ?? request;
  }

  return {getTile};
}
