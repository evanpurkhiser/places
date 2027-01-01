import {sql} from 'drizzle-orm';
import {migrate} from 'drizzle-orm/node-postgres/migrator';
import {afterAll, afterEach, beforeAll, describe, expect, it, vi} from 'vitest';

import {fileURLToPath} from 'node:url';

import {createApp} from '../app.ts';
import {configSchema} from '../config.ts';
import {transitTiles, users} from '../db/schema.ts';
import {testConfig} from '../fixtures/config.ts';
import {createSelectContext} from '../fixtures/context.ts';
import {temporaryDatabase} from '../fixtures/database.ts';

const testUrl = process.env.TEST_DATABASE_URL;

afterEach(() => vi.restoreAllMocks());

it.each(['4096/0', '0/4096', '12/-1', 'a/1'])('rejects invalid tile %s', async tile => {
  const app = createApp(createSelectContext([[users, [{id: 'test'}]]]));
  const response = await app.request(`/api/layers/transit/${tile}`);
  expect(response.status).toBe(400);
});

describe.skipIf(!testUrl)('cached transit routes', () => {
  const {db, create, close, url} = temporaryDatabase('places_transit', testUrl);
  const context = {
    ...createSelectContext([]),
    db,
    config: configSchema.parse({...testConfig, database: {url: url.href}}),
  };
  const app = createApp(context);

  beforeAll(async () => {
    await create();
    await migrate(db, {
      migrationsFolder: fileURLToPath(new URL('../../drizzle', import.meta.url)),
    });
  });
  afterAll(close);

  it('serves a shared vector tile for concurrent and subsequent requests', async () => {
    const tile = Response.json({
      elements: [
        {
          id: 1,
          tags: {colour: '#ff9500'},
          geometry: {
            type: 'LineString',
            coordinates: [
              [139.76, 35.68],
              [139.77, 35.69],
            ],
          },
        },
      ],
    });
    const fetchTile = vi.spyOn(globalThis, 'fetch').mockResolvedValue(tile);
    const request = () => app.request('/api/layers/transit/3638/1612');
    const responses = await Promise.all([request(), request()]);
    responses.push(await request());

    for (const response of responses) {
      expect(response.status).toBe(200);
      expect(await response.text()).toContain('#ff9500');
    }

    expect(fetchTile).toHaveBeenCalledTimes(1);
  });

  it('caches empty coverage and refreshes stale tiles on access', async () => {
    const fetchTile = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(() => Promise.resolve(Response.json({elements: []})));
    const request = () => app.request('/api/layers/transit/100/100');
    const empty = await request();
    await expect(empty.arrayBuffer()).resolves.toHaveProperty('byteLength', 0);
    await request();
    expect(fetchTile).toHaveBeenCalledTimes(1);
    await db
      .update(transitTiles)
      .set({fetchedAt: sql`now() - interval '31 days'`})
      .where(sql`x=100`);
    await expect(request()).resolves.toHaveProperty('status', 200);
    await vi.waitFor(() => expect(fetchTile).toHaveBeenCalledTimes(2));
  });

  it('leaves busy and partial responses uncached until the next request', async () => {
    const fetchTile = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(null, {status: 503}))
      .mockResolvedValueOnce(Response.json({remark: 'timeout', elements: []}))
      .mockResolvedValueOnce(Response.json({elements: []}));
    const request = () => app.request('/api/layers/transit/50/50');

    await expect(request()).resolves.toHaveProperty('status', 502);
    await expect(request()).resolves.toHaveProperty('status', 502);
    await expect(request()).resolves.toHaveProperty('status', 200);
    expect(fetchTile).toHaveBeenCalledTimes(3);
  });
});
