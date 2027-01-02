import {sql} from 'drizzle-orm';
import {z} from 'zod';

import type {Config} from '../../config.ts';
import type {Tile} from '../layers.ts';

const track = z.object({
  id: z.number(),
  tags: z.object({color: z.string()}),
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

function bounds({x, y, z}: Tile) {
  const gridSize = 2 ** z;
  const longitude = (column: number) => (column / gridSize) * 360 - 180;
  const latitude = (row: number) =>
    (Math.atan(Math.sinh(Math.PI * (1 - (2 * row) / gridSize))) * 180) / Math.PI;
  return [latitude(y + 1), longitude(x), latitude(y), longitude(x + 1)].join(',');
}

async function fetchLines(endpoint: string, tile: Tile) {
  const box = bounds(tile);

  // Join colors to local track geometry upstream so long-distance routes
  // only return the ways that intersect this tile.
  const query = `[out:json][timeout:30];
    way[railway~"^(tram|rail|subway|light_rail|monorail|narrow_gauge)$"](${box})->.tracks;
    rel(bw.tracks)[route~"^(tram|train|subway|light_rail)$"][colour];
    foreach->.r(
      way.tracks(r.r);
      convert track ::id=id(),::geom=geom(),color=r.set(t["colour"]);
      out geom;
    );`;
  const response = await fetch(endpoint, {
    method: 'POST',
    body: new URLSearchParams({data: query}),
    headers: {'User-Agent': 'PlacesMap/1.0 (+https://github.com/evanpurkhiser/places)'},
    signal: AbortSignal.timeout(45_000),
  });

  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`Overpass returned ${response.status}`);
  }

  const {elements} = responseSchema.parse(await response.json());

  // Both directions of a route often share the same OSM way.
  const ways = new Map(elements.map(way => [way.id, way]));
  return [...ways.values()].map(({geometry, tags}) => ({geometry, color: tags.color}));
}

export async function transitData(config: Config, tile: Tile) {
  const lines = await fetchLines(config.overpassUrl, tile);
  return sql`(
    SELECT ST_AsMVT(routes, 'routes', 8192) FROM (
      SELECT color, ST_AsMVTGeom(
        ST_Transform(ST_GeomFromGeoJSON(geometry), 3857),
        ST_TileEnvelope(${tile.z}, ${tile.x}, ${tile.y}), 8192
      ) AS geom
      FROM jsonb_to_recordset(${JSON.stringify(lines)}::jsonb)
        AS ways(color text, geometry jsonb)
    ) routes
  )`;
}
