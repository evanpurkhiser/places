import {createORPCClient} from '@orpc/client';
import {RPCLink} from '@orpc/client/fetch';
import type {Client} from '@places/common/contract';
import {sql} from 'drizzle-orm';
import {migrate} from 'drizzle-orm/node-postgres/migrator';
import {PgBoss} from 'pg-boss';
import {afterAll, beforeAll, describe, expect, it, vi} from 'vitest';

import {randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';

import {createApp} from '../app.ts';
import {hashToken} from '../auth.ts';
import {configSchema} from '../config.ts';
import {places, placeSources, sources, placeTags, tags, users} from '../db/schema.ts';
import {withPlacesCli} from '../fixtures/cli.ts';
import {testConfig} from '../fixtures/config.ts';
import {temporaryDatabase} from '../fixtures/database.ts';
import {GoogleUnavailableError} from '../services/google/errors.ts';
import {createGooglePlaces} from '../services/google/index.ts';

const testUrl = process.env.TEST_DATABASE_URL;

describe.skipIf(!testUrl)('place filtering through API and CLI', () => {
  const {db, url, create, close} = temporaryDatabase('places_test', testUrl);
  const google = {...createGooglePlaces(), search: vi.fn()};
  const app = createApp({
    db,
    config: configSchema.parse({...testConfig, database: {url: url.href}}),
    jobs: new PgBoss(url.href),
    google,
  });
  const client: Client = createORPCClient(
    new RPCLink({
      origin: 'http://localhost',
      url: '/rpc',
      fetch: (url, init) => Promise.resolve(app.fetch(new Request(url, init))),
    }),
  );
  const cafeId = randomUUID();
  const bakeryId = randomUUID();

  beforeAll(async () => {
    await create();
    await migrate(db, {
      migrationsFolder: fileURLToPath(new URL('../../drizzle', import.meta.url)),
    });
    await db.insert(places).values([
      {
        id: cafeId,
        googlePlaceId: 'cafe',
        name: 'Cafe',
        formattedAddress: 'New York',
        coordinates: 'SRID=4326;POINT(-74 40)',
        userNote: 'Great coffee',
        timeZone: 'America/New_York',
        hoursWeeklyOpen: [[2520, 2640]],
      },
      {
        id: bakeryId,
        googlePlaceId: 'bakery',
        name: 'Bakery',
        formattedAddress: 'New York',
        coordinates: 'SRID=4326;POINT(-73.9 40)',
      },
    ]);
    const [source] = await db
      .insert(sources)
      .values({
        type: 'instagram',
        data: {caption: 'Coffee', username: 'alice', postedAt: null, thumbnailUrl: null},
      })
      .returning();
    await db.insert(placeSources).values({placeId: cafeId, sourceId: source!.id});
    const [tag] = await db.insert(tags).values({name: 'cafe'}).returning();
    await db
      .insert(placeTags)
      .values({placeId: cafeId, tagId: tag!.id, note: 'Outlets upstairs'});
  }, 30000);

  afterAll(async () => {
    await close();
  });

  it('lists Places user identities through MCP', async () => {
    const token = 'list-users-test-token';
    const [evan] = await db
      .insert(users)
      .values({username: 'evan', tokenHash: hashToken(token)})
      .returning();

    const response = await app.request('/mcp', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: {name: 'list_users', arguments: {}},
      }),
    });

    expect(response.status).toBe(200);
    const {result} = await response.json();
    expect(result.structuredContent).toEqual({
      users: [
        {id: expect.any(String), username: 'admin'},
        {id: evan!.id, username: 'evan'},
      ],
    });
  });

  it('filters sources through the API', async () => {
    const matches = await client.places.list({
      query: 'source[type:instagram, text:coffee]',
    });
    expect(matches.map(place => place.id)).toEqual([cafeId]);
    const without = await client.places.list({query: '!has[source]'});
    expect(without.map(place => place.id)).toEqual([bakeryId]);
  });

  it('filters saved place IDs through the API', async () => {
    const matches = await client.places.list({query: `id[${cafeId}]`});

    expect(matches.map(place => place.id)).toEqual([cafeId]);
  });

  it('preserves unfiltered list calls and the existing place response', async () => {
    const result = await client.places.list();
    expect(result).toHaveLength(2);
    expect(await client.places.list({query: ''})).toEqual(result);
    expect(result.find(place => place.id === cafeId)).toMatchObject({
      coordinates: {latitude: 40, longitude: -74},
      userNote: 'Great coffee',
    });
  });

  it('returns only IDs in the requested order for web search', async () => {
    expect(
      await client.places.searchIds({query: 'name[cafe] OR name[bakery]', sort: 'name'}),
    ).toEqual([bakeryId, cafeId]);
    expect(
      await client.places.searchIds({query: 'tag[cafe]', sort: 'name-desc'}),
    ).toEqual([cafeId]);
  });

  describe('combined area boundaries', () => {
    const circle = 'location[radius(point(-74,40), 6km)]';
    const rectangle = 'location[rect(point(-74.02,40.03), point(-73.86,39.96))]';
    const sector =
      'location[sector(point(-74,40), bearing:90deg, spread:60deg, range:12km)]';

    it.each([
      ['AND', rectangle, [cafeId]],
      ['OR', rectangle, [cafeId, bakeryId]],
      ['AND', sector, [cafeId]],
      ['OR', sector, [cafeId, bakeryId]],
    ] as const)(
      'draws one boundary for a circle %s %s',
      async (operator, other, expected) => {
        const query = `name[a] (${circle} ${operator} ${other})`;
        const {ids, overlay} = await client.places.searchMap({query});

        expect(ids.toSorted()).toEqual(expected.toSorted());
        expect(overlay).toMatchObject({excluded: false, geometry: {type: 'Polygon'}});

        const shape = JSON.stringify(overlay?.geometry);
        const inside = await db
          .select({id: places.id})
          .from(places)
          .where(
            sql`ST_Covers(ST_GeomFromGeoJSON(${shape}::text), ${places.coordinates}::geometry)`,
          );

        expect(inside.map(row => row.id).sort()).toEqual(expected.toSorted());
      },
    );

    it('clips differently styled areas to the intersection and keeps place styles separate', async () => {
      const {overlay, annotations} = await client.places.searchMap({
        query: `(${circle}{overlay:blue} AND ${rectangle}){overlay:green,color:gold}`,
      });

      expect(annotations).toEqual([{ids: [cafeId], style: {color: 'gold'}}]);
      expect(overlay?.parts).toMatchObject([
        {
          color: 'blue',
          excluded: false,
          edges: {type: 'MultiLineString'},
          surface: {type: 'Polygon'},
        },
        {
          color: 'green',
          excluded: false,
          edges: {type: 'MultiLineString'},
          surface: {type: 'Polygon'},
        },
      ]);
      for (const part of overlay?.parts ?? []) {
        const shape = JSON.stringify(part.surface);
        const mask = JSON.stringify(overlay?.geometry);
        const {rows} = await db.execute(
          sql`select ST_Equals(ST_GeomFromGeoJSON(${shape}::text), ST_GeomFromGeoJSON(${mask}::text)) as matches`,
        );
        expect(rows[0].matches).toBe(true);
      }
    });

    it('clips a negated intersection before combining it with another exclusion', async () => {
      const west = 'location[radius(point(-74.04,40), 1km)]';
      const {overlay} = await client.places.searchMap({
        query: `!(${circle}{overlay:blue} AND ${rectangle}) AND !${west}{overlay:orange}`,
      });

      const blue = overlay?.parts.find(part => part.color === 'blue');
      expect(blue?.excluded).toBe(true);
      const surface = JSON.stringify(blue?.surface);
      const {rows} = await db.execute(sql`
        select ST_Covers(shape, ST_Point(-74, 40, 4326)) as center,
               ST_Covers(shape, ST_Point(-74.04, 40, 4326)) as west
        from (select ST_GeomFromGeoJSON(${surface}::text) as shape) as clipped
      `);
      expect(rows[0]).toEqual({center: true, west: false});
    });

    it('preserves a disjoint exclusion without changing the matching area', async () => {
      const {ids, overlay} = await client.places.searchMap({
        query: `${circle} !location[radius(point(-73,40),1km)]`,
      });

      expect(ids).toEqual([cafeId]);
      expect(overlay?.parts).toMatchObject([
        {excluded: false, surface: {type: 'Polygon'}},
        {excluded: true, surface: {type: 'Polygon'}, edges: {type: 'MultiLineString'}},
      ]);
    });

    it('keeps the cut edge and leaves the excluded area unfilled', async () => {
      const {overlay, annotations} = await client.places.searchMap({
        query: `${circle} !location[radius(point(-73.94,40),4km)]{overlay:orange}`,
      });
      expect(annotations).toEqual([]);
      expect(overlay?.parts).toMatchObject([
        {excluded: false, edges: {type: 'MultiLineString'}},
        {
          excluded: true,
          color: 'orange',
          edges: {type: 'MultiLineString'},
          surface: null,
        },
      ]);
    });

    it('restores the default area color inside a hidden group', async () => {
      const {overlay, annotations} = await client.places.searchMap({
        query: `(${circle}{overlay:true} OR ${rectangle}){overlay:false}`,
      });
      const visible = await client.places.searchMap({query: circle});
      expect(overlay).toEqual(visible.overlay);
      expect(annotations).toEqual([]);
    });

    it('hides the overlay while retaining the filter', async () => {
      const {ids, overlay} = await client.places.searchMap({
        query: `${circle}{overlay:false}`,
      });
      expect(ids).toEqual([cafeId]);
      expect(overlay).toBeNull();
    });

    it('returns both disjoint components even without matching places', async () => {
      const {ids, overlay} = await client.places.searchMap({
        query: 'location[radius(point(0,0),1km)] OR location[radius(point(2,0),1km)]',
      });
      expect(ids).toEqual([]);
      expect(overlay).toMatchObject({excluded: false, geometry: {type: 'MultiPolygon'}});
      expect(overlay?.geometry.coordinates).toHaveLength(2);
    });

    it('represents a standalone exclusion by its finite boundary', async () => {
      const {overlay} = await client.places.searchMap({query: `!${circle}`});
      expect(overlay).toMatchObject({excluded: true, geometry: {type: 'Polygon'}});
    });

    it('subtracts a nested exclusion from the enclosing area', async () => {
      const {overlay} = await client.places.searchMap({
        query: `!(location[radius(point(-74,40),1km)] OR location[radius(point(-73.97,40),1km)]) ${circle}`,
      });

      expect(overlay).toMatchObject({excluded: false, geometry: {type: 'Polygon'}});
      expect(overlay?.geometry.coordinates).toHaveLength(3);
    });

    it('omits empty and edge-only intersections', async () => {
      const west = 'location[rect(point(-75,41),point(-74,39))]';
      const east = 'location[rect(point(-74,41),point(-73,39))]';
      const distant = 'location[radius(point(0,0),1mi)]';
      const result = await client.places.searchMap({
        query: `(${west} ${east}) OR (${circle} ${distant})`,
      });

      expect(result.ids).toEqual([cafeId]);
      expect(result.overlay).toBeNull();
    });
  });

  it('merges matching branches over defaults and ignores failed conjunctions', async () => {
    const result = await client.places.searchMap({
      query:
        '(name[a]{color:red} OR name[cafe]{color:gold, icon:⭐} OR (name[a]{variant:large} name[missing])){opacity:0.5, color:blue}',
      sort: 'name',
    });
    expect(result.ids).toEqual([bakeryId, cafeId]);
    expect(result.annotations).toEqual([
      {ids: [bakeryId], style: {color: 'red', opacity: 0.5}},
      {ids: [cafeId], style: {color: 'gold', icon: '⭐', opacity: 0.5}},
    ]);
  });

  it.each(['!tag[cafe]', '(!tag[cafe])'])(
    'styles the matching %s branch',
    async query => {
      const result = await client.places.searchMap({
        query: `tag[cafe]{color:teal} OR ${query}{color:red, opacity:0.2}`,
        sort: 'name',
      });

      expect(result.annotations).toEqual([
        {ids: [bakeryId], style: {color: 'red', opacity: 0.2}},
        {ids: [cafeId], style: {color: 'teal'}},
      ]);
    },
  );

  it('groups equal resolved styles in search order', async () => {
    const result = await client.places.searchMap({
      query:
        '(name[cafe]{color:red}){opacity:0.5} OR name[bakery]{opacity:0.5,color:red}',
      sort: 'name-desc',
    });

    expect(result.ids).toEqual([cafeId, bakeryId]);
    expect(result.annotations).toEqual([
      {ids: [cafeId, bakeryId], style: {color: 'red', opacity: 0.5}},
    ]);
  });

  it('keeps unstyled matches in the ordered results only', async () => {
    const result = await client.places.searchMap({
      query: 'tag[cafe]{opacity:0} OR name[bakery]',
      sort: 'name',
    });

    expect(result).toEqual({
      ids: [bakeryId, cafeId],
      overlay: null,
      annotations: [{ids: [cafeId], style: {opacity: 0}}],
    });
  });

  it('combines tag assignment notes, boolean groups, and missing data', async () => {
    const result = await client.places.list({
      query: '(tag[cafe, notes:outlets] AND notes[coffee]) OR !has[notes]',
    });
    expect(result.map(place => place.id).sort()).toEqual([cafeId, bakeryId].sort());
    const nonCafes = await client.places.list({query: '!tag[cafe]'});
    expect(nonCafes.map(place => place.id)).toEqual([bakeryId]);
  });

  it.each([
    ['open["mon 6 pm", for:2h]', [cafeId]],
    ['open["MON 6PM", until:"mon 8 pm"]', [cafeId]],
    ['open["2026-09-21T18:00:00-04:00", for:2h]', [cafeId]],
    ['open["mon 6pm", for:3h]', []],
    ['!open["mon 6pm"]', []],
    ['!open["mon 9pm"]', [cafeId]],
  ])('filters hours through the API: %s', async (query, expected) => {
    const result = await client.places.list({query});
    expect(result.map(place => place.id)).toEqual(expected);
  });

  it('resolves @now and today through the API', async () => {
    const clock = vi
      .spyOn(Date, 'now')
      .mockReturnValue(Date.parse('2026-09-21T22:00:00Z'));

    try {
      for (const query of ['open[@now, for:2h]', 'open["6 pm", for:2h]']) {
        const result = await client.places.list({query});
        expect(result.map(place => place.id)).toEqual([cafeId]);
      }
    } finally {
      clock.mockRestore();
    }
  });

  it('resolves named origins through the API before filtering saved places', async () => {
    google.search.mockResolvedValue([
      {
        id: 'origin',
        displayName: {text: 'Origin'},
        formattedAddress: 'New York',
        googleMapsUri: 'https://maps.google.com/?q=origin',
        location: {longitude: -74, latitude: 40},
      },
    ]);
    const result = await client.places.list({
      query: 'tag[cafe] location[radius("Origin, NYC", 1mi)]',
    });
    expect(result.map(place => place.id)).toEqual([cafeId]);
    expect(google.search).toHaveBeenCalledWith('Origin, NYC');
  });

  describe('Reference locations and Google errors', () => {
    it('uses a parsed geographic point as @ref and for distance sorting', async () => {
      google.search.mockClear();
      const referenceLocation = 'point(-74, 40)';
      const nearby = await client.places.list({
        query: 'location[radius(@ref, 1mi)]',
        referenceLocation,
      });

      expect(nearby.map(place => place.id)).toEqual([cafeId]);
      const nearest = await client.places.list({referenceLocation, sort: 'distance'});
      const farthest = await client.places.list({
        referenceLocation,
        sort: 'distance-desc',
      });

      expect(nearest.map(place => place.id)).toEqual([cafeId, bakeryId]);
      expect(farthest.map(place => place.id)).toEqual([bakeryId, cafeId]);
      expect(google.search).not.toHaveBeenCalled();
    });

    it('resolves a reference-location name through the geographic point resolver', async () => {
      google.search.mockClear();
      google.search.mockResolvedValueOnce([
        {
          id: 'origin',
          displayName: {text: 'Origin'},
          formattedAddress: 'New York',
          googleMapsUri: 'https://maps.google.com/?q=origin',
          location: {longitude: -74, latitude: 40},
        },
      ]);

      const result = await client.places.list({
        query: 'location[radius(@ref, 1mi)]',
        referenceLocation: 'Origin, NYC',
      });

      expect(result.map(place => place.id)).toEqual([cafeId]);
      expect(google.search).toHaveBeenCalledExactlyOnceWith('Origin, NYC');
    });

    it('requires a reference location for distance sorting', async () => {
      await expect(client.places.list({sort: 'distance'})).rejects.toMatchObject({
        code: 'BAD_REQUEST',
      });
    });

    it('returns query diagnostics for unmatched origins and service errors for outages', async () => {
      google.search.mockResolvedValueOnce([]);
      await expect(
        client.places.list({query: 'location[radius("missing", 1mi)]'}),
      ).rejects.toMatchObject({
        code: 'BAD_REQUEST',
        data: {
          diagnostics: [
            {code: 'invalid_value', message: 'No place found for "missing".'},
          ],
        },
      });
      google.search.mockRejectedValueOnce(
        new GoogleUnavailableError('Google Places search failed. Try again.'),
      );
      await expect(
        client.places.list({query: 'location[radius("NYC", 1mi)]'}),
      ).rejects.toMatchObject({
        code: 'SERVICE_UNAVAILABLE',
        message: 'Google Places search failed. Try again.',
      });
    });

    it('maps shared Google input errors to query diagnostics and import errors', async () => {
      await expect(
        client.places.list({query: 'location[radius("gmaps:bad/id", 1mi)]'}),
      ).rejects.toMatchObject({
        code: 'BAD_REQUEST',
        data: {
          diagnostics: [{code: 'invalid_value', message: 'Invalid Google Place ID.'}],
        },
      });
      await expect(client.places.import({input: 'gmaps:bad/id'})).rejects.toMatchObject({
        code: 'BAD_REQUEST',
        message: 'Invalid Google Place ID.',
      });
    });

    it('maps Google availability errors at the import RPC boundary', async () => {
      const resolve = vi
        .spyOn(google, 'resolve')
        .mockRejectedValueOnce(
          new GoogleUnavailableError('Could not reach Google Maps. Try again.'),
        );

      try {
        await expect(
          client.places.import({input: 'https://maps.app.goo.gl/example'}),
        ).rejects.toMatchObject({
          code: 'SERVICE_UNAVAILABLE',
          message: 'Could not reach Google Maps. Try again.',
        });
      } finally {
        resolve.mockRestore();
      }
    });
  });

  it.each([
    'tag[',
    'location[radius(@home, 1mi)]',
    'location[within("Manhattan, NYC")]',
    'tag[custom()]',
    'tag[cafe]{color:bogus}',
    'tag[missing]',
    'open["6 p.m."]',
    'open[@now, for:2h, until:@now]',
    'open[@now, until:"mon 6pm"]',
  ])('returns structured diagnostics for %s', async query => {
    await expect(client.places.list({query})).rejects.toMatchObject({
      code: 'BAD_REQUEST',
      data: {
        diagnostics: [
          expect.objectContaining({
            code: expect.any(String),
            message: expect.any(String),
            location: {
              start: expect.objectContaining({offset: expect.any(Number)}),
              end: expect.objectContaining({offset: expect.any(Number)}),
            },
          }),
        ],
      },
    });
  });

  it('prints filtered JSON and structured query errors through the CLI', async () => {
    await withPlacesCli({fetch: app.fetch, port: 15190}, async ({run: cli}) => {
      async function matchingIds(query: string) {
        const {stdout} = await cli('list', '--query', query);
        return JSON.parse(stdout).map((place: {id: string}) => place.id);
      }

      expect(await matchingIds('tag[cafe]')).toEqual([cafeId]);
      expect(await matchingIds('open["mon 6 pm", for:2h]')).toEqual([cafeId]);
      expect(await matchingIds('source[text:coffee]')).toEqual([cafeId]);
      const {stdout: documentation} = await cli('docs', 'filter');
      expect(documentation).toMatch(/^Filter language\n/);
      expect(documentation).toContain('Map attributes');
      expect(documentation).toContain('normal, large, or focused');
      expect(documentation).toMatch(/Named values: red, .* or gray/);
      expect(documentation).toContain(
        'Example: (tag[type.cafe] OR tag[type.bakery]){color:blue}',
      );
      expect(documentation).toContain('Example: tag[favorite]');
      expect(documentation).toContain('Example: source[instagram]');
      expect(documentation).not.toMatch(/^"/);

      try {
        await cli('list', '--query', 'tag[');
        throw new Error('Expected CLI failure');
      } catch (error) {
        expect(error).toMatchObject({code: 1, stdout: ''});
        const {stderr} = error as {stderr: string};
        expect(JSON.parse(stderr)).toMatchObject({
          diagnostics: [{code: 'syntax', location: expect.any(Object)}],
        });
      }
    });
  });
});
