import {eq, inArray, sql} from 'drizzle-orm';
import {migrate} from 'drizzle-orm/node-postgres/migrator';
import {afterAll, beforeAll, describe, expect, it, vi} from 'vitest';

import {randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';

import {
  places,
  placeSaves,
  placeSources,
  sources,
  placeTags,
  tags,
  users,
} from '../db/schema.ts';
import {temporaryDatabase} from '../fixtures/database.ts';

import {compilePlaceQuery} from './index.ts';

const testUrl = process.env.TEST_DATABASE_URL;

describe.skipIf(!testUrl)('filter engine with PostgreSQL', () => {
  const {db, create, close} = temporaryDatabase('places_filter', testUrl);
  const aliceId = randomUUID();
  const bobId = randomUUID();
  const blankId = randomUUID();

  beforeAll(async () => {
    await create();
    await migrate(db, {
      migrationsFolder: fileURLToPath(new URL('../../drizzle', import.meta.url)),
    });
    const saved = await db
      .insert(places)
      .values([
        {
          googlePlaceId: 'a',
          name: 'Cafe',
          createdAt: new Date('2024-02-29T00:00:00Z'),
          formattedAddress: 'NYC',
          coordinates: 'SRID=4326;POINT(-74 40)',
          userNote: '100%_good',
        },
        {
          googlePlaceId: 'b',
          name: 'Bar',
          createdAt: new Date('2024-03-01T00:00:00Z'),
          formattedAddress: 'NYC',
          coordinates: 'SRID=4326;POINT(-74 40)',
          userNote: '',
        },
        {
          googlePlaceId: 'c',
          name: 'Empty',
          createdAt: new Date('2025-01-01T00:00:00Z'),
          formattedAddress: 'NYC',
          coordinates: 'SRID=4326;POINT(-74 40)',
          userNote: null,
        },
      ])
      .returning();
    const savers = await db
      .insert(users)
      .values([{username: 'evan'}, {username: 'alice'}])
      .returning();
    await db.insert(placeSaves).values([
      {placeId: saved[0]!.id, userId: savers[0]!.id, savedAt: saved[0]!.createdAt},
      {
        placeId: saved[0]!.id,
        userId: savers[1]!.id,
        savedAt: new Date('2025-03-01T00:00:00Z'),
      },
      {placeId: saved[1]!.id, userId: savers[1]!.id, savedAt: saved[1]!.createdAt},
    ]);

    const assigned = await db
      .insert(tags)
      .values([{name: 'cafe'}, {name: 'laptop-friendly'}])
      .returning();

    await db.insert(sources).values([
      {
        id: aliceId,
        type: 'instagram',
        url: 'https://www.instagram.com/p/AlicePost/',
        description: 'Neighborhood favorites',
        data: {
          caption: 'Coffee crawl 100%_good',
          username: 'Alice',
          postedAt: null,
          thumbnailUrl: null,
        },
      },
      {
        id: bobId,
        type: 'instagram',
        description: 'Date night',
        data: {caption: 'Cocktails', username: 'bob', postedAt: null, thumbnailUrl: null},
      },
      {
        id: blankId,
        type: 'instagram',
        data: {caption: '', username: null, postedAt: null, thumbnailUrl: null},
      },
      {
        type: 'instagram',
        description: 'Unattached source',
        data: {caption: 'Secret', username: 'orphan', postedAt: null, thumbnailUrl: null},
      },
    ]);
    await db.insert(placeSources).values([
      {placeId: saved[0]!.id, sourceId: aliceId},
      {placeId: saved[0]!.id, sourceId: bobId},
      {placeId: saved[0]!.id, sourceId: blankId},
      {placeId: saved[1]!.id, sourceId: aliceId, description: 'Quiet patio'},
    ]);

    await db.insert(placeTags).values([
      {placeId: saved[0]!.id, tagId: assigned[0]!.id, note: 'upstairs'},
      {placeId: saved[0]!.id, tagId: assigned[1]!.id, note: 'outlets'},
      {placeId: saved[1]!.id, tagId: assigned[0]!.id, note: 'outlets'},
    ]);
  }, 30000);

  afterAll(async () => {
    await close();
  });

  async function names(query: string) {
    const predicate = await compilePlaceQuery(query, {db});
    const rows = await db
      .select({name: places.name})
      .from(places)
      .where(predicate)
      .orderBy(places.name);

    return rows.map(row => row.name);
  }

  it('counts back calendar months from the query instant, clamping to leap day', async () => {
    const clock = vi
      .spyOn(Date, 'now')
      .mockReturnValue(Date.parse('2024-03-31T00:00:00Z'));

    try {
      expect(await names('saved[>=-1mo] saved[<-30d]')).toEqual(['Cafe']);
      expect(await names('saved[>-1mo, by:alice]')).toEqual(['Bar', 'Cafe']);
      expect(await names('saved[<=-1y]')).toEqual([]);
    } finally {
      clock.mockRestore();
    }
  });

  it.each([
    ['has[source]', ['Bar', 'Cafe']],
    ['source[]', ['Bar', 'Cafe']],
    ['!has[source]', ['Empty']],
    ['source[type:INSTAGRAM]', ['Bar', 'Cafe']],
    ['source[INSTAGRAM]', ['Bar', 'Cafe']],
    ['source[instagram, text:cocktails]', ['Cafe']],
    ['source[unknown]', []],
    ['source[type:unknown]', []],
    ['source[type:""]', []],
    ['source[url:""]', []],
    ['source[text:cocktails]', ['Cafe']],
    ['!source[text:cocktails]', ['Bar', 'Empty']],
    ['source[text:coffee] source[text:cocktails]', ['Cafe']],
    ['source[text:coffee]', ['Bar', 'Cafe']],
    ['source[text:neighborhood]', ['Bar', 'Cafe']],
    ['source[text:patio]', ['Bar']],
    ['source[text:"date night"]', ['Cafe']],
    ['source[text:="date night"]', ['Cafe']],
    ['source[text:=night]', []],
    ['source[text:"100%_good"]', ['Bar', 'Cafe']],
    ['source[text:"cof*crawl"]', ['Bar', 'Cafe']],
    ['source[text:"Secret"]', []],
    ['source[url:"https://www.instagram.com/p/AlicePost/"]', ['Bar', 'Cafe']],
    ['source[url:"https://www.instagram.com/p/alicepost/"]', []],
    ['source[url:"https://www.instagram.com/p/AlicePost"]', []],
    ['source[text:cocktails] OR !has[source]', ['Cafe', 'Empty']],
    ['source[type:instagram] tag[laptop-friendly]', ['Cafe']],
    ['tag[name:laptop-friendly]', ['Cafe']],
  ])('matches attached sources: %s', async (query, expected) => {
    expect(await names(query)).toEqual(expected);
  });

  it('correlates source IDs and nullable metadata without duplicating places', async () => {
    expect(await names(`source[id:${aliceId}]`)).toEqual(['Bar', 'Cafe']);
    expect(await names(`source[instagram, ${aliceId}]`)).toEqual(['Bar', 'Cafe']);
    expect(await names(`source[id:${bobId}, text:coffee]`)).toEqual([]);
    expect(await names(`source[id:${randomUUID()}]`)).toEqual([]);
    expect(await names(`source[id:${blankId}, text:*]`)).toEqual([]);
    expect(await names(`!source[id:${blankId}, text:*]`)).toEqual([
      'Bar',
      'Cafe',
      'Empty',
    ]);
  });

  it.each([
    ['saved[2024]', ['Bar', 'Cafe']],
    ['saved[=2024-02]', ['Cafe']],
    ['saved[2024-02-29]', ['Cafe']],
    ['saved[on:>=2025]', ['Empty']],
    ['saved[>2024]', ['Empty']],
    ['saved[<=2024-02]', ['Cafe']],
    ['saved[>=2024-03] saved[<2025]', ['Bar']],
    ['saved[2025, by:alice]', ['Cafe']],
    ['saved[by:alice, on:2024]', ['Bar']],
    ['saved[by:alice] saved[2024]', ['Bar', 'Cafe']],
    ['saved[>=2025-03, by:=alice] saved[<2025-04, by:alice]', ['Cafe']],
    ['saved[on:>=2024, by:evan]', ['Cafe']],
    ['saved[2024, by:unknown]', []],
    ['saved[by:evan]', ['Cafe']],
    ['saved[by:alice]', ['Bar', 'Cafe']],
    ['saved[by:evan] saved[by:alice]', ['Cafe']],
    ['saved[by:evan] OR saved[by:alice]', ['Bar', 'Cafe']],
    ['!saved[by:evan]', ['Bar', 'Empty']],
    ['saved[by:EVAN]', []],
    ['saved[by:ev*]', []],
    ['saved[by:unknown]', []],
  ])('matches place savers: %s', async (query, expected) => {
    expect(await names(query)).toEqual(expected);
  });

  it('matches whole-place tag negation and avoids duplicate results', async () => {
    expect(await names('tag[cafe*] OR tag[laptop-*]')).toEqual(['Bar', 'Cafe']);
    expect(await names('!tag[cafe]')).toEqual(['Empty']);
    expect(await names('!tag[=cafe]')).toEqual(['Empty']);
  });

  it('measures radius in meters across the antimeridian and supports negation', async () => {
    const inserted = await db
      .insert(places)
      .values([
        {
          googlePlaceId: 'radius-near',
          name: 'RadiusNear',
          formattedAddress: '',
          coordinates: 'SRID=4326;POINT(-179.999 0)',
        },
        {
          googlePlaceId: 'radius-far',
          name: 'RadiusFar',
          formattedAddress: '',
          coordinates: 'SRID=4326;POINT(-179.98 0)',
        },
      ])
      .returning({id: places.id});

    try {
      expect(await names('location[radius(point(179.999, 0), 300m)]')).toEqual([
        'RadiusNear',
      ]);
      expect(
        await names('name[Radius*] !location[radius(point(179.999, 0), 300m)]'),
      ).toEqual(['RadiusFar']);
      expect(await names('location[radius(point(-74, 40), 1ft)]')).toEqual([
        'Bar',
        'Cafe',
        'Empty',
      ]);
    } finally {
      const insertedPlacePredicate = inArray(
        places.id,
        inserted.map(row => row.id),
      );

      await db.delete(places).where(insertedPlacePredicate);
    }
  });

  it('buffers every sector edge, crosses the antimeridian, and handles north wrap', async () => {
    const fixtures = [
      ['SectorOrigin', 0, 0],
      ['SectorBehind', 199, 270],
      ['SectorTooFarBehind', 201, 270],
      ['SectorAhead', 900, 90],
      ['SectorCap', 1199, 90],
      ['SectorPastCap', 1201, 90],
      ['SectorSide', 1000, 110],
      ['SectorOutside', 1000, 130],
      ['SectorNorthWest', 900, 355],
      ['SectorNorthEast', 900, 5],
    ] as const;
    const fixtureRows = fixtures.map(([name, distance, bearing]) => ({
      googlePlaceId: randomUUID(),
      name,
      formattedAddress: '',
      coordinates: sql`ST_Project(ST_SetSRID(ST_MakePoint(179.999, 0), 4326)::geography, ${distance}::double precision, radians(${bearing}))`,
    }));

    const inserted = await db
      .insert(places)
      .values(fixtureRows)
      .returning({id: places.id});
    const sector = 'location[sector(point(179.999, 0), bearing:90deg, range:1km)]';

    try {
      const [endpoint] = await db
        .select({
          longitude: sql<number>`ST_X(${places.coordinates}::geometry)`,
          latitude: sql<number>`ST_Y(${places.coordinates}::geometry)`,
        })
        .from(places)
        .where(eq(places.name, 'SectorAhead'));
      const towards = `towards:point(${endpoint!.longitude}, ${endpoint!.latitude})`;
      expect(await names(`location[sector(point(179.999, 0), ${towards})]`)).toEqual([
        'SectorAhead',
        'SectorBehind',
        'SectorOrigin',
        'SectorSide',
      ]);
      expect(
        await names(`location[sector(point(179.999, 0), ${towards}, range:1km)]`),
      ).toEqual(await names(sector));
      const actualNames = await names(
        `location[sector(point(179.999, 0), ${towards}, spread:360deg)]`,
      );

      const expectedNames = fixtures
        .map(([name]) => name)
        .filter(name => !['SectorCap', 'SectorPastCap'].includes(name))
        .sort();

      expect(actualNames).toEqual(expectedNames);
      expect(await names(sector)).toEqual([
        'SectorAhead',
        'SectorBehind',
        'SectorCap',
        'SectorOrigin',
        'SectorSide',
      ]);
      expect(await names(`name[Sector*] !${sector}`)).toEqual([
        'SectorNorthEast',
        'SectorNorthWest',
        'SectorOutside',
        'SectorPastCap',
        'SectorTooFarBehind',
      ]);
      expect(
        await names(
          'location[sector(point(179.999, 0), bearing:0deg, range:1km, buffer:1m)]',
        ),
      ).toEqual(['SectorNorthEast', 'SectorNorthWest', 'SectorOrigin']);
      expect(
        await names(
          'location[sector(point(179.999, 0), towards:point(-179, 0), range:1km)]',
        ),
      ).toEqual(await names(sector));
      expect(
        await names(
          'location[sector(point(179.999, 0), bearing:90deg, spread:270deg, range:1km, buffer:1m)]',
        ),
      ).toEqual([
        'SectorAhead',
        'SectorNorthEast',
        'SectorNorthWest',
        'SectorOrigin',
        'SectorOutside',
        'SectorSide',
      ]);
      const namesWithinRange = await names(
        'location[sector(point(179.999, 0), bearing:90deg, spread:360deg, range:1km)]',
      );

      const expectedWithinRange = fixtures
        .map(([name]) => name)
        .filter(name => name !== 'SectorPastCap')
        .sort();

      expect(namesWithinRange).toEqual(expectedWithinRange);
    } finally {
      const insertedPlacePredicate = inArray(
        places.id,
        inserted.map(row => row.id),
      );

      await db.delete(places).where(insertedPlacePredicate);
    }
  });

  it('correlates tag assignment notes', async () => {
    expect(await names('tag[cafe, notes:outlet]')).toEqual(['Bar']);
    expect(await names('!tag[cafe, notes:outlet]')).toEqual(['Cafe', 'Empty']);
  });

  it('matches rectangle interiors and edges, wrapped bounds, and degenerate bounds', async () => {
    const fixtures = [
      ['RectCenter', 0, 0],
      ['RectNorthwest', -10, 10],
      ['RectSoutheast', 10, -10],
      ['RectNorth', 0, 10],
      ['RectSouth', 0, -10],
      ['RectWest', -10, 0],
      ['RectEast', 10, 0],
      ['RectOutside', 10.001, 0],
      ['RectAbove', 0, 10.001],
      ['RectWrappedEast', 175, 0],
      ['RectWrappedWest', -175, 0],
    ] as const;
    const fixtureRows = fixtures.map(([name, lng, lat]) => ({
      googlePlaceId: randomUUID(),
      name,
      formattedAddress: '',
      coordinates: `SRID=4326;POINT(${lng} ${lat})`,
    }));

    const inserted = await db
      .insert(places)
      .values(fixtureRows)
      .returning({id: places.id});
    const rectangle = 'location[rect(point(-10, 10), point(10, -10))]';

    try {
      expect(await names(rectangle)).toEqual([
        'RectCenter',
        'RectEast',
        'RectNorth',
        'RectNorthwest',
        'RectSouth',
        'RectSoutheast',
        'RectWest',
      ]);
      expect(await names(`name[Rect*] !${rectangle}`)).toEqual([
        'RectAbove',
        'RectOutside',
        'RectWrappedEast',
        'RectWrappedWest',
      ]);
      expect(await names('location[rect(point(170, 10), point(-170, -10))]')).toEqual([
        'RectWrappedEast',
        'RectWrappedWest',
      ]);
      expect(await names('location[rect(point(0, 0), point(0, 0))]')).toEqual([
        'RectCenter',
      ]);
      expect(await names('location[rect(point(0, 10), point(0, -10))]')).toEqual([
        'RectCenter',
        'RectNorth',
        'RectSouth',
      ]);
      expect(
        await names('name[Rect*] location[rect(point(-180, 90), point(180, -90))]'),
      ).toEqual(fixtures.map(([name]) => name).sort());
      const actualNames = await names(
        'name[Rect*] location[rect(point(-170, 90), point(170, -90))]',
      );

      const expectedNames = fixtures
        .map(([name]) => name)
        .filter(name => !name.startsWith('RectWrapped'))
        .sort();

      expect(actualNames).toEqual(expectedNames);
    } finally {
      const insertedPlacePredicate = inArray(
        places.id,
        inserted.map(row => row.id),
      );

      await db.delete(places).where(insertedPlacePredicate);
    }
  });

  it('treats absent or empty notes as false and negation as their complement', async () => {
    expect(await names('notes[*]')).toEqual(['Cafe']);
    expect(await names('notes[""]')).toEqual(['Cafe']);
    expect(await names('notes[=""]')).toEqual([]);
    expect(await names('!notes[*]')).toEqual(['Bar', 'Empty']);
    expect(await names('!has[notes]')).toEqual(['Bar', 'Empty']);
    expect(await names('!notes[=missing]')).toEqual(['Bar', 'Cafe', 'Empty']);
  });

  it('keeps SQL wildcards literal and scopes notes to the place', async () => {
    expect(await names('notes["%_good"]')).toEqual(['Cafe']);
    expect(await names('notes[outlet]')).toEqual([]);
    expect(await names('!has[tag]')).toEqual(['Empty']);
  });
  it('distinguishes literal pattern characters from wildcard matches in PostgreSQL', async () => {
    const fixtures = [
      ['Literal', 'a%_good'],
      ['Near', 'abgood'],
      ['Star', 'a*tail'],
      ['Expanded', 'axxtail'],
      ['Backslash', String.raw`a\tail`],
      ['Quote', "x' OR 1=1 --"],
    ];
    const fixtureRows = fixtures.map(([name, note]) => ({
      googlePlaceId: randomUUID(),
      name: name!,
      userNote: note,
      formattedAddress: 'NYC',
      coordinates: 'SRID=4326;POINT(-74 40)',
    }));

    const inserted = await db
      .insert(places)
      .values(fixtureRows)
      .returning({id: places.id});

    try {
      expect(await names('notes["%_good"]')).toEqual(['Cafe', 'Literal']);
      expect(await names(String.raw`notes["a\*t*"]`)).toEqual(['Star']);
      expect(await names('notes[="a*tail"]')).toEqual(['Star']);
      expect(await names(String.raw`notes["a\\tail"]`)).toEqual(['Backslash']);
      expect(await names(`notes["x' OR 1=1 --"]`)).toEqual(['Quote']);
    } finally {
      const insertedPlacePredicate = inArray(
        places.id,
        inserted.map(row => row.id),
      );

      await db.delete(places).where(insertedPlacePredicate);
    }
  });

  it('validates exact tags across every boolean branch before selecting places', async () => {
    await expect(names('name[*] OR !tag[missing]')).rejects.toThrow(
      'Unknown tag: missing',
    );
    expect(await names('tag[missing.*]')).toEqual([]);
  });
  it('combines membership and note exclusion when assignment notes are absent', async () => {
    const [place] = await db
      .insert(places)
      .values({
        googlePlaceId: randomUUID(),
        name: 'NoNote',
        formattedAddress: 'NYC',
        coordinates: 'SRID=4326;POINT(-74 40)',
      })
      .returning();
    const [tag] = await db.select().from(tags).where(eq(tags.name, 'cafe'));

    try {
      await db.insert(placeTags).values({placeId: place!.id, tagId: tag!.id});
      expect(await names('tag[cafe] AND !tag[cafe, notes:=outlets]')).toEqual([
        'Cafe',
        'NoNote',
      ]);
      expect(await names('!tag[cafe, notes:=outlets]')).toEqual([
        'Cafe',
        'Empty',
        'NoNote',
      ]);
    } finally {
      await db.delete(places).where(eq(places.id, place!.id));
    }
  });
});
