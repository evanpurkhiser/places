import {Hono} from 'hono';
import {z} from 'zod';

import type {RequestContext} from '../context.ts';
import {layerTile, tileSchema} from '../services/layers.ts';

const coordinate = z.string().regex(/^\d+$/).transform(Number);

const tile = z
  .object({layer: z.string(), z: coordinate, x: coordinate, y: coordinate})
  .pipe(tileSchema);

export const layersApi = new Hono<{Variables: RequestContext}>();

layersApi.get('/:layer/:z/:x/:y', async c => {
  const parsed = tile.safeParse(c.req.param());

  if (!parsed.success) {
    return c.json({error: 'Invalid layer tile.'}, 400);
  }

  try {
    const data = await layerTile(c.var, parsed.data);

    return new Response(new Uint8Array(data), {
      headers: {
        'Content-Type': 'application/vnd.mapbox-vector-tile',
        'Cache-Control': 'private, max-age=3600',
      },
    });
  } catch {
    return c.json({error: 'Layer tile unavailable.'}, 502);
  }
});
