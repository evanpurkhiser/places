import {createORPCClient} from '@orpc/client';
import {RPCLink} from '@orpc/client/fetch';
import type {Client} from '@places/common/contract';
import {sql} from 'drizzle-orm';
import {migrate} from 'drizzle-orm/node-postgres/migrator';
import {afterAll, afterEach, beforeAll, describe, expect, it, vi} from 'vitest';

import {setImmediate, setTimeout as delay} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';

import {createApp} from '../app.ts';
import {configSchema} from '../config.ts';
import {places, layerTiles, users} from '../db/schema.ts';
import {testConfig} from '../fixtures/config.ts';
import {createSelectContext} from '../fixtures/context.ts';
import {temporaryDatabase} from '../fixtures/database.ts';
import {startJobs} from '../jobs/index.ts';
import {registerLayerWorker, layerQueue} from '../jobs/layers.ts';
import {tileMatch} from '../services/layers.ts';

vi.mock(import('node:timers/promises'), {spy: true});

const testUrl = process.env.TEST_DATABASE_URL;

afterEach(() => vi.restoreAllMocks());

it.each([
  'transit/12/4096/0',
  'transit/12/0/4096',
  'transit/12/12/-1',
  'transit/12/a/1',
  'transit/11/0/0',
  'unknown/12/0/0',
])('rejects invalid tile %s', async tile => {
  const app = createApp(createSelectContext([[users, [{id: 'test'}]]]));
  const response = await app.request(`/api/layers/${tile}`);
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

  it('plans distinct tiles and prioritizes the most matching places', async () => {
    const jobs = await startJobs(url.href);
    try {
      const server = createApp({...context, jobs});
      const link = new RPCLink({
        origin: 'http://localhost',
        url: '/rpc',
        fetch: (url, init) => Promise.resolve(server.fetch(new Request(url, init))),
      });
      const client: Client = createORPCClient(link);
      const place = (name: string, point: string) => ({
        name,
        googlePlaceId: name,
        formattedAddress: name,
        coordinates: `SRID=4326;POINT(${point})`,
      });
      await db
        .insert(places)
        .values([
          place('Tokyo A', '139.767 35.681'),
          place('Tokyo B', '139.768 35.682'),
          place('NYC', '-73.994 40.708'),
          {...place('Deleted', '0 0'), deletedAt: new Date()},
        ]);
      await db
        .insert(layerTiles)
        .values({layer: 'transit', z: 12, x: 1206, y: 1540, data: Buffer.from('old')});

      const cache = client.layers.cache;
      await expect(cache({layer: 'transit', dryRun: true})).resolves.toMatchObject({
        matched: 3,
        tiles: 2,
        fresh: 1,
        wouldQueue: 1,
        queued: 0,
      });
      await expect(jobs.findJobs(layerQueue)).resolves.toHaveLength(0);
      await expect(cache({query: 'name[NYC]'})).resolves.toMatchObject({
        matched: 1,
        queued: 0,
      });
      await expect(cache({force: true})).resolves.toMatchObject({queued: 2});
      await expect(cache({})).resolves.toMatchObject({alreadyQueued: 1, queued: 0});
      const [first] = await jobs.fetch(layerQueue);
      expect(first?.data).toEqual({
        tile: {layer: 'transit', z: 12, x: 3638, y: 1612},
        force: true,
      });

      vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({elements: []}));
      vi.mocked(delay).mockResolvedValueOnce(undefined);
      await registerLayerWorker(jobs, context);
      await vi.waitFor(
        async () => {
          const [tile] = await db
            .select()
            .from(layerTiles)
            .where(tileMatch({layer: 'transit', z: 12, x: 1206, y: 1540}));
          expect(tile?.data.byteLength).toBe(0);
        },
        {timeout: 5000},
      );
    } finally {
      await jobs.stop();
    }
  });

  it('keeps concurrent tile requests independent across apps', async () => {
    const stalled = Promise.withResolvers<Response>();
    const fetchTile = vi
      .spyOn(globalThis, 'fetch')
      .mockReturnValueOnce(stalled.promise)
      .mockResolvedValueOnce(Response.json({elements: []}));
    const path = '/api/layers/transit/12/200/200';
    const first = app.request(path);

    try {
      await vi.waitFor(() => expect(fetchTile).toHaveBeenCalledTimes(1));
      const other = createApp(context).request(path);
      await vi.waitFor(() => expect(fetchTile).toHaveBeenCalledTimes(2));
      await expect(other).resolves.toHaveProperty('status', 200);
    } finally {
      stalled.resolve(new Response(null, {status: 503}));
      await first;
    }
  });

  it('skips abandoned cold tiles and finishes shared and in-flight requests', async () => {
    const stalled = Promise.withResolvers<Response>();
    const fetchTile = vi
      .spyOn(globalThis, 'fetch')
      .mockReturnValueOnce(stalled.promise)
      .mockImplementation(() => Promise.resolve(Response.json({elements: []})));
    // Resolve cache reads in request order while the first fetch blocks the queue.
    const reads = createSelectContext([
      [users, [{id: 'test'}]],
      [layerTiles, []],
    ]);
    vi.spyOn(db, 'select').mockImplementation(reads.db.select);
    const controller = new AbortController();
    const request = (x: number, signal?: AbortSignal) =>
      app.request(`/api/layers/transit/12/${x}/300`, {signal});
    const active = request(300, controller.signal);
    await vi.waitFor(() => expect(fetchTile).toHaveBeenCalledTimes(1));

    const abandoned = request(301, controller.signal);
    const shared = request(302, controller.signal);
    const visible = request(302);
    await setImmediate();

    controller.abort();
    stalled.resolve(Response.json({elements: []}));

    await expect(active).resolves.toHaveProperty('status', 200);
    await expect(abandoned).resolves.toHaveProperty('status', 204);
    await expect(visible).resolves.toHaveProperty('status', 200);
    await expect(shared).resolves.toHaveProperty('status', 200);
    expect(fetchTile).toHaveBeenCalledTimes(2);

    await expect(request(301)).resolves.toHaveProperty('status', 200);
    expect(fetchTile).toHaveBeenCalledTimes(3);
  });

  it('serves a shared vector tile for concurrent and subsequent requests', async () => {
    const point = {x: 3638, y: 1612, data: Buffer.from('other')};
    await db.insert(layerTiles).values([
      {...point, layer: 'other', z: 12},
      {...point, layer: 'transit', z: 13},
    ]);

    const tile = Response.json({
      elements: [
        {
          id: 1,
          tags: {color: '#ff9500'},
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
    const request = () => app.request('/api/layers/transit/12/3638/1612');
    const responses = await Promise.all([request(), request()]);
    responses.push(await request());

    for (const response of responses) {
      expect(response.status).toBe(200);
      const data = await response.text();
      expect(data).toContain('color');
      expect(data).toContain('#ff9500');
    }

    expect(fetchTile).toHaveBeenCalledTimes(1);
  });

  it('caches empty coverage and refreshes stale tiles on access', async () => {
    const fetchTile = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(() => Promise.resolve(Response.json({elements: []})));
    const request = () => app.request('/api/layers/transit/12/100/100');
    const empty = await request();
    await expect(empty.arrayBuffer()).resolves.toHaveProperty('byteLength', 0);
    await request();
    expect(fetchTile).toHaveBeenCalledTimes(1);
    await db
      .update(layerTiles)
      .set({fetchedAt: sql`now() - interval '31 days'`})
      .where(sql`x=100`);
    const stale = app.request('/api/layers/transit/12/100/100', {
      signal: AbortSignal.abort(),
    });
    await expect(stale).resolves.toHaveProperty('status', 200);
    await vi.waitFor(() => expect(fetchTile).toHaveBeenCalledTimes(2));
  });

  it('leaves busy and partial responses uncached until the next request', async () => {
    const fetchTile = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(null, {status: 503}))
      .mockResolvedValueOnce(Response.json({remark: 'timeout', elements: []}))
      .mockResolvedValueOnce(Response.json({elements: []}));
    const request = () => app.request('/api/layers/transit/12/50/50');

    await expect(request()).resolves.toHaveProperty('status', 502);
    await expect(request()).resolves.toHaveProperty('status', 502);
    await expect(request()).resolves.toHaveProperty('status', 200);
    expect(fetchTile).toHaveBeenCalledTimes(3);
  });
});
