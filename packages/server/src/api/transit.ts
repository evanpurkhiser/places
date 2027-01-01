import {transitGridSize} from '@places/common/transit';
import {Hono} from 'hono';
import {z} from 'zod';

import type {RequestContext} from '../context.ts';
import {transitTile} from '../services/transit.ts';

const coordinate = z
  .string()
  .regex(/^\d+$/)
  .transform(Number)
  .pipe(z.number().lt(transitGridSize));

const tile = z.object({x: coordinate, y: coordinate});

export const transitApi = new Hono<{Variables: RequestContext}>();

transitApi.get('/:x/:y', async c => {
  const parsed = tile.safeParse(c.req.param());

  if (!parsed.success) {
    return c.json({error: 'Invalid transit tile.'}, 400);
  }

  try {
    const data = await transitTile(c.var.db, c.var.config.overpassUrl, parsed.data);

    return new Response(new Uint8Array(data), {
      headers: {
        'Content-Type': 'application/vnd.mapbox-vector-tile',
        'Cache-Control': 'private, max-age=3600',
      },
    });
  } catch {
    return c.json({error: 'Transit routes unavailable.'}, 502);
  }
});
