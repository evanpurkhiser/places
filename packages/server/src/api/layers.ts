import {Hono} from 'hono';
import {z} from 'zod';

import type {HttpContext} from '../context.ts';
import {tileSchema} from '../services/layers.ts';

const coordinate = z.string().regex(/^\d+$/).transform(Number);

const tile = z
  .object({layer: z.string(), z: coordinate, x: coordinate, y: coordinate})
  .pipe(tileSchema);

export const layersApi = new Hono<{Variables: HttpContext}>();

layersApi.get('/:layer/:z/:x/:y', async c => {
  const parsed = tile.safeParse(c.req.param());

  if (!parsed.success) {
    return c.json({error: 'Invalid layer tile.'}, 400);
  }

  try {
    const data = await c.var.layers.getTile(parsed.data, c.req.raw.signal);

    if (data === null) {
      return c.body(null, 204);
    }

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
