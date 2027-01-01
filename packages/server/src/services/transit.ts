import {transitGridSize, transitZoom} from '@places/common/transit';
import {and, eq, sql} from 'drizzle-orm';
import {z} from 'zod';

import type {Database} from '../db/index.ts';
import {transitTiles} from '../db/schema.ts';

const track = z.object({
  id: z.number(),
  tags: z.object({colour: z.string()}),
  geometry: z.object({
    type: z.literal('LineString'),
    coordinates: z.array(z.tuple([z.number(), z.number()])).min(2),
  }),
});

const responseSchema = z.object({
  // Overpass can return partial results and a runtime error with HTTP 200.
  remark: z.never().optional(),
  elements: z.array(track),
});

interface Tile {
  x: number;
  y: number;
}

function bounds({x, y}: Tile) {
  const longitude = (column: number) => (column / transitGridSize) * 360 - 180;
  const latitude = (row: number) =>
    (Math.atan(Math.sinh(Math.PI * (1 - (2 * row) / transitGridSize))) * 180) / Math.PI;
  return [latitude(y + 1), longitude(x), latitude(y), longitude(x + 1)].join(',');
}

async function fetchLines(endpoint: string, tile: Tile) {
  const box = bounds(tile);
  const url = new URL(endpoint);

  // Join colours to local track geometry upstream so long-distance routes
  // only return the ways that intersect this tile.
  url.searchParams.set(
    'data',
    `[out:json][timeout:30];
    way[railway~"^(tram|rail|subway|light_rail|monorail|narrow_gauge)$"](${box})->.tracks;
    rel(bw.tracks)[route~"^(tram|train|subway|light_rail)$"][colour];
    foreach->.r(
      way.tracks(r.r);
      convert track ::id=id(),::geom=geom(),colour=r.set(t["colour"]);
      out geom;
    );`,
  );
  const response = await fetch(url, {
    headers: {'User-Agent': 'PlacesMap/1.0'},
    signal: AbortSignal.timeout(45_000),
  });

  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`Overpass returned ${response.status}`);
  }

  const {elements} = responseSchema.parse(await response.json());

  // Both directions of a route often share the same OSM way.
  const ways = new Map(elements.map(way => [way.id, way]));
  return [...ways.values()].map(({geometry, tags}) => ({geometry, colour: tags.colour}));
}

async function refresh(db: Database, endpoint: string, tile: Tile) {
  const lines = await fetchLines(endpoint, tile);
  const data = sql`(
    SELECT ST_AsMVT(routes, 'routes', 8192) FROM (
      SELECT colour, ST_AsMVTGeom(
        ST_Transform(ST_GeomFromGeoJSON(geometry), 3857),
        ST_TileEnvelope(${transitZoom}, ${tile.x}, ${tile.y}), 8192
      ) AS geom
      FROM jsonb_to_recordset(${JSON.stringify(lines)}::jsonb)
        AS ways(colour text, geometry jsonb)
    ) routes
  )`;
  const [stored] = await db
    .insert(transitTiles)
    .values({...tile, data})
    .onConflictDoUpdate({
      target: [transitTiles.x, transitTiles.y],
      set: {data: sql`excluded.data`, fetchedAt: sql`now()`},
    })
    .returning({data: transitTiles.data});

  return stored!.data;
}

const pending = new Map<string, Promise<Buffer>>();
let ready: Promise<Buffer | void> = Promise.resolve();
const transitTileLifetime = 30 * 24 * 60 * 60 * 1000;

export async function transitTile(db: Database, endpoint: string, tile: Tile) {
  const [cached] = await db
    .select()
    .from(transitTiles)
    .where(and(eq(transitTiles.x, tile.x), eq(transitTiles.y, tile.y)));

  if (cached && Date.now() - cached.fetchedAt.getTime() < transitTileLifetime) {
    return cached.data;
  }

  const key = `${tile.x}/${tile.y}`;
  const existing = pending.get(key);

  if (existing) {
    return cached?.data ?? existing;
  }

  // Serialize cold loads to avoid bursts of requests to public Overpass servers.
  const request = ready
    .then(() => refresh(db, endpoint, tile))
    .finally(() => pending.delete(key));
  ready = request.catch(() => console.warn('Transit tile refresh failed', key));
  pending.set(key, request);

  return cached?.data ?? request;
}
