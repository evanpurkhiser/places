import {createORPCClient} from '@orpc/client';
import {RPCLink} from '@orpc/client/fetch';
import type {Client} from '@places/common/contract';
import {placeTag} from '@places/common/contract/place';
import {migrate} from 'drizzle-orm/node-postgres/migrator';
import OpenAI from 'openai';
import {PgBoss} from 'pg-boss';
import {afterAll, beforeAll, beforeEach, describe, expect, it, vi} from 'vitest';

import {randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';

import {createApp} from '../app.ts';
import {hashToken} from '../auth.ts';
import {configSchema} from '../config.ts';
import {googleTaggingConfig} from '../config/google.ts';
import {
  namespaces,
  places,
  placeSources,
  placeTags,
  sources,
  tags,
  users,
} from '../db/schema.ts';
import {withPlacesCli} from '../fixtures/cli.ts';
import {testConfig} from '../fixtures/config.ts';
import {temporaryDatabase} from '../fixtures/database.ts';
import {createGoogleTagger, type GoogleTagger} from '../importers/google-tags.ts';
import {importPlace} from '../importers/import-place.ts';
import {importQueue, registerImportWorker} from '../jobs/gmaps-import.ts';
import {syncPlace} from '../jobs/gmaps-sync.ts';
import {
  importQueue as instagramQueue,
  queueOptions as instagramOptions,
} from '../jobs/instagram-import.ts';
import {createGooglePlaces} from '../services/google/index.ts';

const testUrl = process.env.TEST_DATABASE_URL;

const details = {
  id: 'ChIJtest',
  displayName: {text: 'Test Cafe'},
  formattedAddress: 'New York, NY',
  googleMapsUri: 'https://maps.google.com/?q=place_id:ChIJtest',
  location: {latitude: 40.72, longitude: -73.98},
  timeZone: 'America/New_York',
  hoursWeeklyOpen: [
    [1980, 2160],
    [2220, 2460],
  ] as Array<[number, number]>,
  businessStatus: 'OPERATIONAL',
  googleMetadata: {id: 'ChIJtest', rating: 4.7},
};

describe.skipIf(!testUrl)('place import with PostgreSQL and pg-boss', () => {
  const {db, url, create, close} = temporaryDatabase('places_test', testUrl);
  const jobs = new PgBoss(url.href);
  const config = configSchema.parse({...testConfig, database: {url: url.href}});
  const google = {
    ...createGooglePlaces(),
    getMetadata: vi.fn().mockResolvedValue(details),
  };
  const tagger = vi.fn<GoogleTagger>();
  const app = createApp({db, jobs, google, config});
  const client: Client = createORPCClient(
    new RPCLink({
      origin: 'http://localhost',
      url: '/rpc',
      fetch: (url, init) => Promise.resolve(app.fetch(new Request(url, init))),
    }),
  );

  beforeAll(async () => {
    await create();
    await migrate(db, {
      migrationsFolder: fileURLToPath(new URL('../../drizzle', import.meta.url)),
    });
    await jobs.start();
    await jobs.createQueue(instagramQueue, instagramOptions);
    await jobs.createQueue(importQueue, {retryLimit: 1, retryDelay: 0});
    await registerImportWorker(jobs, {db, google, tagger}, config.workers[importQueue]);
  }, 30000);

  beforeEach(async () => {
    await db.delete(places);
    await db.delete(tags);
    await db.delete(namespaces);
    await db.delete(sources);
    tagger.mockReset().mockResolvedValue([]);
    google.getMetadata.mockReset().mockResolvedValue(details);
  });

  afterAll(async () => {
    await jobs.stop();
    await close();
  });

  async function waitForState(jobId: string, state: 'completed' | 'failed') {
    await vi.waitFor(
      async () => {
        const status = await client.places.getImportRun({jobId});
        expect(status.state).toBe(state);
      },
      {timeout: 15000, interval: 100},
    );

    return client.places.getImportRun({jobId});
  }

  it.each([true, false])(
    'saves review and explicit tags on new direct imports (model succeeds: %s)',
    async success => {
      const [type, imported] = await db
        .insert(namespaces)
        .values([{name: 'type'}, {name: 'imported'}])
        .returning();
      const [review, cafe, explicit] = await db
        .insert(tags)
        .values([
          {name: 'imported.needs-review', namespaceId: imported!.id},
          {name: 'type.cafe', namespaceId: type!.id},
          {name: 'favorite'},
          {name: 'type.archived', namespaceId: type!.id, archived: true},
        ])
        .returning();

      const response = {
        status: 'completed',
        output: [
          {
            type: 'message',
            role: 'assistant',
            content: [{type: 'output_text', text: JSON.stringify({tags: ['type.cafe']})}],
          },
        ],
      };
      const fetch = vi.fn((_url: RequestInfo | URL, _init?: RequestInit) =>
        Promise.resolve(
          success ? Response.json(response) : new Response(null, {status: 503}),
        ),
      );
      const openai = new OpenAI({apiKey: 'test', fetch});
      const tagging = googleTaggingConfig.parse({
        ...testConfig.instagram,
        alwaysApplyTags: ['imported.needs-review'],
        requiredNamespaces: ['type'],
      });
      tagger.mockImplementation(createGoogleTagger(db, openai, tagging));
      const input = {
        input: 'gmaps:ChIJtest',
        tags: [{tag: explicit!.name, note: 'Keep this'}],
      };
      const first = await client.places.import(input);
      const {placeIds} = await waitForState(first.jobId, 'completed');
      const assignments = await db.select().from(placeTags);

      expect(assignments).toHaveLength(success ? 3 : 2);
      const explicitAssignment = expect.objectContaining({
        tagId: explicit!.id,
        note: 'Keep this',
      });
      expect(assignments).toContainEqual(expect.objectContaining({tagId: review!.id}));
      expect(assignments).toContainEqual(explicitAssignment);
      const body = String(fetch.mock.calls[0]![1]!.body);
      expect(JSON.parse(body).input).toEqual(JSON.stringify(details.googleMetadata));
      expect(body).not.toContain('type.archived');

      if (success) {
        expect(assignments).toContainEqual(expect.objectContaining({tagId: cafe!.id}));
      }

      await client.places.untag({placeId: placeIds[0]!, tag: review!.id});
      const repeat = await client.places.import(input);
      await waitForState(repeat.jobId, 'completed');

      expect(fetch).toHaveBeenCalledTimes(1);
      expect(await db.select().from(placeTags)).toHaveLength(assignments.length - 1);
    },
    30000,
  );

  it('lists each saver once and preserves their first save time', async () => {
    const token = 'second-saver-token';
    const [second] = await db
      .insert(users)
      .values({username: 'second-saver', tokenHash: hashToken(token)})
      .returning();
    const secondClient: Client = createORPCClient(
      new RPCLink({
        origin: 'http://localhost',
        url: '/rpc',
        headers: {Authorization: `Bearer ${token}`},
        fetch: (url, init) => Promise.resolve(app.fetch(new Request(url, init))),
      }),
    );

    const firstImport = await client.places.import({input: 'gmaps:ChIJtest'});
    const first = await waitForState(firstImport.jobId, 'completed');
    const [original] = await client.places.list();
    expect(original?.savedBy).toEqual([
      {userId: expect.any(String), username: 'admin', savedAt: original?.createdAt},
    ]);

    const secondImport = await secondClient.places.import({input: 'gmaps:ChIJtest'});
    const afterSecond = await waitForState(secondImport.jobId, 'completed');
    expect(afterSecond.placeIds).toEqual(first.placeIds);
    const [shared] = await client.places.list();
    expect(shared?.savedBy).toEqual([
      original?.savedBy[0],
      {userId: second!.id, username: 'second-saver', savedAt: expect.any(Date)},
    ]);

    const retry = await secondClient.places.import({input: 'gmaps:ChIJtest'});
    await waitForState(retry.jobId, 'completed');
    expect(await client.places.list()).toEqual([shared]);

    const catalog = await app.request('/api/catalog');
    expect(catalog.status).toBe(200);
    const snapshot = await catalog.json();
    const savers = shared!.savedBy;

    const expectedUsers = savers.map(({userId, username}) => ({id: userId, username}));
    const expectedPlaceSaves = savers.map(({userId, savedAt}) => ({
      placeId: shared!.id,
      userId,
      savedAt: savedAt.toISOString(),
    }));

    expect(snapshot.users).toEqual(expect.arrayContaining(expectedUsers));
    expect(snapshot.place_saves).toEqual(expect.arrayContaining(expectedPlaceSaves));
    expect(snapshot.place_saves).toHaveLength(savers.length);
  }, 20000);

  describe('Source associations', () => {
    it('attaches source details through the import worker', async () => {
      const [source] = await db.insert(sources).values({type: 'instagram'}).returning();
      const recommendation = {
        sourceId: source!.id,
        description: 'Recommended for the pastries.',
        data: {evidence: 'Caption mentions pastries', timestamps: [2, 5]},
      };
      const jobId = await jobs.send(importQueue, {
        googlePlaceId: 'ChIJtest',
        notes: 'My own note',
        source: recommendation,
      });
      const status = await waitForState(jobId!, 'completed');

      expect(tagger).not.toHaveBeenCalled();
      expect(await db.select().from(placeSources)).toMatchObject([
        {...recommendation, placeId: status.placeIds[0]},
      ]);
      expect(await db.select().from(places)).toMatchObject([{userNote: 'My own note'}]);
    });

    it('adds sources to an existing place and updates only supplied relation fields', async () => {
      const [first, second] = await db
        .insert(sources)
        .values([{type: 'instagram'}, {type: 'instagram'}])
        .returning();
      const [original, review] = await db
        .insert(tags)
        .values([{name: 'favorite'}, {name: 'needs-review'}])
        .returning();
      const result = await importPlace(
        db,
        google,
        'ChIJtest',
        [{tagId: original!.id, note: 'My tag note'}],
        'My place note',
        {
          sourceId: first!.id,
          description: 'Original recommendation',
          data: {evidence: 'Original caption'},
        },
      );
      await importPlace(
        db,
        google,
        'ChIJtest',
        [{tagId: review!.id}, {tagId: original!.id, note: 'Replacement'}],
        'Replacement',
        {sourceId: second!.id},
      );
      expect(await db.select().from(placeTags)).toMatchObject([
        {tagId: original!.id, note: 'My tag note'},
      ]);
      expect(await db.select().from(placeTags)).toHaveLength(1);
      expect(await db.select().from(places)).toMatchObject([{userNote: 'My place note'}]);
      await importPlace(db, google, 'ChIJtest', [], undefined, {
        sourceId: first!.id,
        description: 'Updated recommendation',
      });
      await importPlace(db, google, 'ChIJtest', [], undefined, {sourceId: first!.id});

      const relations = await db.select().from(placeSources);
      expect(relations).toHaveLength(2);
      expect(relations.find(row => row.sourceId === first!.id)).toMatchObject({
        placeId: result.placeIds[0],
        description: 'Updated recommendation',
        data: {evidence: 'Original caption'},
      });
      expect(google.getMetadata).toHaveBeenCalledTimes(1);

      await importPlace(db, google, 'ChIJtest', [], undefined, {
        sourceId: first!.id,
        description: null,
        data: null,
      });
      const cleared = await db.select().from(placeSources);
      expect(cleared.find(row => row.sourceId === first!.id)).toMatchObject({
        description: null,
        data: null,
      });
    });

    it('deduplicates source associations under concurrent imports', async () => {
      const [source] = await db.insert(sources).values({type: 'instagram'}).returning();
      const imports = [1, 2].map(() =>
        importPlace(db, google, 'ChIJtest', [], undefined, {
          sourceId: source!.id,
          description: 'A recommendation',
        }),
      );

      const results = await Promise.all(imports);
      expect(results[0]).toEqual(results[1]);
      expect(await db.select().from(placeSources)).toHaveLength(1);
    });

    it('rolls back a new place when its source does not exist', async () => {
      const importWithUnknownSource = importPlace(db, google, 'ChIJtest', [], undefined, {
        sourceId: randomUUID(),
      });

      await expect(importWithUnknownSource).rejects.toThrow();
      expect(await db.select().from(places)).toEqual([]);
      expect(await db.select().from(placeSources)).toEqual([]);
    });
  });

  describe('Place imports', () => {
    it('queues only the resolved ID, persists metadata, and exposes named coordinates', async () => {
      const submitted = await client.places.import({input: 'gmaps:ChIJtest'});
      const job = await jobs.getJobById(importQueue, submitted.jobId);

      expect(job?.data).toEqual({googlePlaceId: 'ChIJtest', tags: []});

      const result = await waitForState(submitted.jobId, 'completed');
      const saved = await client.places.list();

      expect(result.placeIds).toEqual([saved[0]?.id]);
      expect(saved).toHaveLength(1);
      expect(saved[0]).toMatchObject({
        name: 'Test Cafe',
        formattedAddress: 'New York, NY',
        googleMapsUrl: details.googleMapsUri,
        coordinates: details.location,
        timeZone: details.timeZone,
        hoursWeeklyOpen: details.hoursWeeklyOpen,
        businessStatus: details.businessStatus,
        googleMetadata: details.googleMetadata,
        lastSync: expect.any(Date),
      });
    }, 20000);

    it('imports missing hours and refreshes canonical IDs without duplicate places', async () => {
      google.getMetadata.mockResolvedValue({
        ...details,
        id: 'canonical',
        timeZone: null,
        hoursWeeklyOpen: null,
        businessStatus: null,
      });
      const first = await importPlace(db, google, 'oldId');
      const repeated = await importPlace(db, google, 'anotherOldId');
      expect(repeated).toEqual(first);
      const saved = await client.places.list();
      expect(saved).toHaveLength(1);
      expect(saved[0]).toMatchObject({
        googlePlaceId: 'canonical',
        timeZone: null,
        hoursWeeklyOpen: null,
        businessStatus: null,
        lastSync: expect.any(Date),
      });
    });

    it('reuses existing places and handles concurrent imports without duplicate rows', async () => {
      const [first, second] = await Promise.all([
        importPlace(db, google, 'ChIJtest'),
        importPlace(db, google, 'ChIJtest'),
      ]);

      expect(first).toEqual(second);
      expect(await client.places.list()).toHaveLength(1);
      google.getMetadata.mockClear();

      const submitted = await client.places.import({input: 'gmaps:ChIJtest'});

      const completed = await waitForState(submitted.jobId, 'completed');
      expect(completed.placeIds).toEqual(first.placeIds);
      expect(google.getMetadata).not.toHaveBeenCalled();
    }, 20000);

    it('preserves the winning import assignments when concurrent imports create the same place', async () => {
      const importedTags = await db
        .insert(tags)
        .values([{name: 'first'}, {name: 'second'}])
        .returning();
      const imports = importedTags.map(tag =>
        importPlace(db, google, 'ChIJtest', [{tagId: tag.id, note: tag.name}], tag.name),
      );

      const results = await Promise.all(imports);
      expect(results[0]).toEqual(results[1]);
      const [saved] = await db.select().from(places);
      const winner = importedTags.find(tag => tag.name === saved!.userNote)!;
      expect(await db.select().from(placeTags)).toMatchObject([
        {tagId: winner.id, note: winner.name},
      ]);
      expect(await db.select().from(placeTags)).toHaveLength(1);
    });
  });

  describe('Place listing', () => {
    it('lists every tag association with metadata and notes, including on filtered places', async () => {
      const {
        placeIds: [placeId],
      } = await importPlace(db, google, 'ChIJtest');
      const [untagged] = await db
        .insert(places)
        .values({
          googlePlaceId: 'untagged',
          name: 'Untagged',
          formattedAddress: '',
          coordinates: 'SRID=4326;POINT(-74 40)',
        })
        .returning();
      const cafe = await client.tags.create({
        name: 'cafe',
        icon: {emoji: '☕'},
        description: 'Coffee shops',
      });
      const favorite = await client.tags.create({name: 'favorite', icon: {emoji: '⭐'}});
      const cafeAssignment = await client.places.tag({
        placeId: placeId!,
        tag: cafe.id,
        notes: 'Order the espresso',
      });
      const favoriteAssignment = await client.places.tag({
        placeId: placeId!,
        tag: favorite.id,
      });

      const all = await client.places.list();
      expect(all).toHaveLength(2);
      expect(all.find(place => place.id === untagged!.id)?.tags).toEqual([]);

      const filtered = await client.places.list({query: 'tag[cafe]'});
      expect(filtered).toHaveLength(1);
      expect(filtered[0]?.tags).toEqual([
        {...placeTag.parse(cafeAssignment), tag: cafe},
        {...placeTag.parse(favoriteAssignment), tag: favorite},
      ]);
      expect(await client.places.list({query: 'name[missing]'})).toEqual([]);

      await client.tags.update({id: cafe.id, icon: {emoji: '🫖'}});
      const updatedPlaces = await client.places.list({query: 'tag[cafe]'});

      expect(updatedPlaces[0]?.tags[0]?.tag.icon).toEqual({emoji: '🫖'});
      await client.places.untag({placeId: placeId!, tag: favorite.id});
      const untaggedPlaces = await client.places.list({query: 'tag[cafe]'});

      expect(untaggedPlaces[0]?.tags).toHaveLength(1);
    });

    it('lists every source association and its source metadata on filtered places', async () => {
      const {
        placeIds: [placeId],
      } = await importPlace(db, google, 'ChIJtest');
      const [otherPlace] = await db
        .insert(places)
        .values({
          googlePlaceId: 'other',
          name: 'Other',
          formattedAddress: '',
          coordinates: 'SRID=4326;POINT(-74 40)',
        })
        .returning();
      const [first, second] = await db
        .insert(sources)
        .values([
          {
            type: 'instagram',
            externalId: 'first',
            url: 'https://www.instagram.com/p/first/',
            description: 'A cafe post',
            data: {
              caption: 'Coffee',
              username: 'alice',
              postedAt: null,
              thumbnailUrl: null,
            },
          },
          {type: 'instagram', externalId: 'second'},
        ])
        .returning();
      const [firstAssignment, secondAssignment] = await db
        .insert(placeSources)
        .values([
          {
            placeId: placeId!,
            sourceId: first!.id,
            description: 'Order the coffee',
            data: {evidence: 'Caption mentions coffee'},
            createdAt: new Date('2026-09-20T00:00:00Z'),
          },
          {
            placeId: placeId!,
            sourceId: second!.id,
            createdAt: new Date('2026-09-21T00:00:00Z'),
          },
        ])
        .returning();

      const all = await client.places.list();
      expect(all.find(place => place.id === otherPlace!.id)?.sources).toEqual([]);

      const filtered = await client.places.list({query: 'source[text:coffee]'});
      expect(filtered).toHaveLength(1);
      expect(filtered[0]?.sources).toEqual([
        {...secondAssignment, source: second},
        {...firstAssignment, source: first},
      ]);
    });

    it('sorts places by name, saved date, or latest recommendation', async () => {
      const saved = await db
        .insert(places)
        .values([
          {
            googlePlaceId: 'beta',
            name: 'Beta',
            formattedAddress: '',
            coordinates: 'SRID=4326;POINT(-74 40)',
            createdAt: new Date('2026-01-03T00:00:00Z'),
          },
          {
            googlePlaceId: 'alpha',
            name: 'Alpha',
            formattedAddress: '',
            coordinates: 'SRID=4326;POINT(-74 40)',
            createdAt: new Date('2026-01-03T00:00:00Z'),
          },
          {
            googlePlaceId: 'gamma',
            name: 'Gamma',
            formattedAddress: '',
            coordinates: 'SRID=4326;POINT(-74 40)',
            createdAt: new Date('2026-04-01T00:00:00Z'),
          },
        ])
        .returning();
      const savedByName = new Map(saved.map(place => [place.name, place]));
      const recommendations = await db
        .insert(sources)
        .values([{type: 'instagram'}, {type: 'instagram'}])
        .returning();

      await db.insert(placeSources).values([
        {
          placeId: savedByName.get('Beta')!.id,
          sourceId: recommendations[0]!.id,
          createdAt: new Date('2026-03-01T00:00:00Z'),
        },
        {
          placeId: savedByName.get('Alpha')!.id,
          sourceId: recommendations[1]!.id,
          createdAt: new Date('2026-03-01T00:00:00Z'),
        },
      ]);

      const names = async (
        sort?:
          | 'name'
          | 'name-asc'
          | 'name-desc'
          | 'recently-saved'
          | 'recently-saved-asc'
          | 'recently-saved-desc'
          | 'recently-recommended'
          | 'recently-recommended-asc'
          | 'recently-recommended-desc',
      ) => {
        const listed = await client.places.list(sort ? {sort} : undefined);

        return listed.map(place => place.name);
      };

      expect(await names('name')).toEqual(['Alpha', 'Beta', 'Gamma']);
      expect(await names('name-asc')).toEqual(['Alpha', 'Beta', 'Gamma']);
      expect(await names('name-desc')).toEqual(['Gamma', 'Beta', 'Alpha']);
      expect(await names()).toEqual(['Gamma', 'Alpha', 'Beta']);
      expect(await names('recently-saved')).toEqual(['Gamma', 'Alpha', 'Beta']);
      expect(await names('recently-saved-asc')).toEqual(['Alpha', 'Beta', 'Gamma']);
      expect(await names('recently-saved-desc')).toEqual(['Gamma', 'Alpha', 'Beta']);

      await db.insert(places).values({
        googlePlaceId: 'delta',
        name: 'Delta',
        formattedAddress: '',
        coordinates: 'SRID=4326;POINT(-74 40)',
        createdAt: new Date('2026-01-01T00:00:00Z'),
      });

      const newestFirst = ['Alpha', 'Beta', 'Gamma', 'Delta'];

      expect(await names('recently-recommended')).toEqual(newestFirst);
      expect(await names('recently-recommended-desc')).toEqual(newestFirst);
      expect(await names('recently-recommended-asc')).toEqual([
        'Alpha',
        'Beta',
        'Delta',
        'Gamma',
      ]);
    });
  });

  describe('Tags and saved places', () => {
    it('resolves names and IDs, deduplicates tags, and preserves tags on reimport', async () => {
      const cafe = await client.tags.create({name: 'cafe'});
      const favorite = await client.tags.create({name: 'favorite'});
      const submitted = await client.places.import({
        input: 'gmaps:ChIJtest',
        tags: [{tag: ' CAFE '}, {tag: cafe.id}, {tag: cafe.id}],
      });
      const result = await waitForState(submitted.jobId, 'completed');

      expect(await db.select().from(placeTags)).toMatchObject([
        {placeId: result.placeIds[0], tagId: cafe.id},
      ]);

      google.getMetadata.mockClear();
      const repeated = await client.places.import({
        input: 'gmaps:ChIJtest',
        tags: [{tag: cafe.id}, {tag: favorite.id}],
      });

      await waitForState(repeated.jobId, 'completed');
      const savedTags = await db.select().from(placeTags);
      expect(savedTags.map(row => row.tagId)).toEqual([cafe.id]);
      expect(google.getMetadata).not.toHaveBeenCalled();
    }, 20000);

    it('applies initial tag notes, resolves aliases, and preserves them on reimport', async () => {
      const bathroom = await client.tags.create({name: 'nice-bathroom'});
      const cafe = await client.tags.create({name: 'cafe'});

      for (const [tagNotes, expected] of [
        [
          [
            {tag: ' Nice-Bathroom ', note: 'Old'},
            {tag: bathroom.id, note: '  Code 1234\nDownstairs  '},
          ],
          '  Code 1234\nDownstairs  ',
        ],
        [[], '  Code 1234\nDownstairs  '],
        [[{tag: bathroom.name, note: 'Code 5678'}], '  Code 1234\nDownstairs  '],
        [[{tag: bathroom.id, note: ''}], '  Code 1234\nDownstairs  '],
      ] as const) {
        const submitted = await client.places.import({
          input: 'gmaps:ChIJtest',
          tags: [{tag: cafe.name}, ...tagNotes, {tag: bathroom.id}],
          notes: 'General place note',
        });

        await waitForState(submitted.jobId, 'completed');
        const assignments = await db.select().from(placeTags);

        expect(assignments).toHaveLength(2);
        const expectedAssignments = expect.arrayContaining([
          expect.objectContaining({tagId: bathroom.id, note: expected}),
          expect.objectContaining({tagId: cafe.id, note: null}),
        ]);

        expect(assignments).toEqual(expectedAssignments);
        expect(await client.places.list()).toMatchObject([
          {userNote: 'General place note'},
        ]);
      }
    }, 60000);

    it('tags existing places, preserves and edits notes, and removes assignments idempotently', async () => {
      const {
        placeIds: [placeId],
      } = await importPlace(db, google, 'ChIJtest');
      const tag = await client.tags.create({name: 'nice-bathroom'});
      const input = {placeId: placeId!, tag: tag.id};
      const first = await client.places.tag({...input, tag: ' Nice-Bathroom '});

      expect(first).toMatchObject({placeId, tagId: tag.id, note: null});
      expect(first.txid).toBeGreaterThan(0);

      for (const [notes, expected] of [
        ['  Code 1234\nDownstairs  ', '  Code 1234\nDownstairs  '],
        [undefined, '  Code 1234\nDownstairs  '],
        ['Code 5678', 'Code 5678'],
        ['', null],
      ]) {
        expect(await client.places.tag({...input, notes: notes ?? undefined})).toEqual({
          ...first,
          txid: expect.any(Number),
          note: expected,
        });
        expect(await db.select().from(placeTags)).toHaveLength(1);
      }

      await client.places.tag({...input, notes: 'Removed with assignment'});
      expect(await client.places.untag({...input, tag: tag.name})).toEqual({
        placeId,
        tagId: tag.id,
        removed: true,
        txid: expect.any(Number),
      });
      expect(await client.places.untag(input)).toEqual({
        placeId,
        tagId: tag.id,
        removed: false,
        txid: null,
      });
      expect(await db.select().from(placeTags)).toEqual([]);
      expect(await client.tags.get({id: tag.id})).toMatchObject({id: tag.id});
      expect(await client.places.list()).toHaveLength(1);
      expect(await client.places.tag(input)).toMatchObject({note: null});
    });

    it('soft-deletes a saved place through MCP until it is directly re-imported', async () => {
      const [source] = await db
        .insert(sources)
        .values({type: 'instagram', externalId: 'delete-test'})
        .returning();
      const tag = await client.tags.create({name: 'delete-test'});
      const {
        placeIds: [placeId],
      } = await importPlace(
        db,
        google,
        'ChIJtest',
        [{tagId: tag.id}],
        'Try the pastries',
        {
          sourceId: source!.id,
          description: 'Recommended for the pastries',
        },
      );

      const response = await app.request('/mcp', {
        method: 'POST',
        headers: {'content-type': 'application/json'},
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: {name: 'places_delete', arguments: {id: placeId}},
        }),
      });
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({
        result: {structuredContent: {id: placeId}},
      });
      expect(await client.places.list()).toEqual([]);
      expect(await client.places.list({query: `id["${placeId}"]`})).toEqual([]);
      expect(await client.places.searchIds({query: `id["${placeId}"]`})).toEqual([]);
      const catalog = await app.request('/api/catalog');
      expect(catalog.status).toBe(200);
      await expect(catalog.json()).resolves.toMatchObject({places: []});
      expect(await syncPlace(db, google, placeId!)).toEqual({placeId, status: 'missing'});
      await expect(
        client.places.untag({placeId: placeId!, tag: tag.id}),
      ).rejects.toMatchObject({
        code: 'NOT_FOUND',
      });

      await expect(client.places.delete({id: placeId!})).rejects.toMatchObject({
        code: 'NOT_FOUND',
      });

      expect(
        await importPlace(db, google, 'ChIJtest', [], undefined, {
          sourceId: source!.id,
          description: 'Another recommendation',
        }),
      ).toEqual({placeIds: []});
      expect(await client.places.list()).toEqual([]);

      expect(await importPlace(db, google, 'ChIJtest')).toEqual({placeIds: [placeId]});
      expect(await client.places.list()).toMatchObject([
        {
          id: placeId,
          userNote: 'Try the pastries',
          tags: [{tagId: tag.id}],
          sources: [{sourceId: source!.id, description: 'Recommended for the pastries'}],
        },
      ]);
    });

    it('rejects missing places and tags for assignment commands', async () => {
      const {
        placeIds: [placeId],
      } = await importPlace(db, google, 'ChIJtest');
      const tag = await client.tags.create({name: 'favorite'});

      for (const action of [client.places.tag, client.places.untag]) {
        await expect(
          action({placeId: randomUUID(), tag: tag.name}),
        ).rejects.toMatchObject({
          code: 'NOT_FOUND',
        });

        for (const missing of ['missing', randomUUID()]) {
          await expect(action({placeId: placeId!, tag: missing})).rejects.toMatchObject({
            code: 'NOT_FOUND',
          });
        }
      }

      expect(await db.select().from(placeTags)).toEqual([]);
    });

    it('rejects unknown tag names and IDs before queuing', async () => {
      const send = vi.spyOn(jobs, 'send');

      try {
        for (const tag of ['missing', randomUUID()]) {
          await expect(
            client.places.import({input: 'gmaps:ChIJtest', tags: [{tag}]}),
          ).rejects.toMatchObject({
            code: 'BAD_REQUEST',
            message: `Tag not found: ${tag}`,
          });
        }

        const importWithMissingTag = client.places.import({
          input: 'gmaps:ChIJtest',
          tags: [{tag: 'missing', note: 'Code'}],
        });

        await expect(importWithMissingTag).rejects.toMatchObject({
          code: 'BAD_REQUEST',
          message: 'Tag not found: missing',
        });

        expect(send).not.toHaveBeenCalled();
      } finally {
        send.mockRestore();
      }
    });
  });

  it('saves initial notes and preserves them on reimport', async () => {
    for (const [notes, expected] of [
      ['  First note\nSecond line  ', '  First note\nSecond line  '],
      [undefined, '  First note\nSecond line  '],
      ['Replacement note', '  First note\nSecond line  '],
      ['', '  First note\nSecond line  '],
    ]) {
      const submitted = await client.places.import({
        input: 'gmaps:ChIJtest',
        notes: notes ?? undefined,
      });

      await waitForState(submitted.jobId, 'completed');
      expect(await client.places.list()).toMatchObject([{userNote: expected}]);
    }
  }, 60000);

  it('replaces and clears a saved place note through MCP', async () => {
    const {
      placeIds: [id],
    } = await importPlace(db, google, 'ChIJtest', [], 'Original note');

    for (const notes of ['  First line\nSecond line  ', '']) {
      const userNote = notes || null;
      const response = await app.request('/mcp', {
        method: 'POST',
        headers: {'content-type': 'application/json'},
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: {name: 'places_update', arguments: {id, notes}},
        }),
      });

      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({
        result: {structuredContent: {id, userNote}},
      });
      expect(await client.places.list()).toMatchObject([{id, userNote}]);
    }
  });

  it('requires an update field and only updates active saved places', async () => {
    const {
      placeIds: [id],
    } = await importPlace(db, google, 'ChIJtest', [], 'Original note');

    await expect(client.places.update({id: id!})).rejects.toMatchObject({
      code: 'BAD_REQUEST',
    });
    await client.places.delete({id: id!});
    await expect(
      client.places.update({id: id!, notes: 'New note'}),
    ).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });

  it('rolls back a new place if a tag was deleted before the worker runs', async () => {
    await expect(
      importPlace(db, google, 'ChIJtest', [{tagId: randomUUID()}]),
    ).rejects.toThrow();
    expect(await client.places.list()).toEqual([]);
  });

  it('retries transient metadata failures and eventually creates the place', async () => {
    google.getMetadata.mockRejectedValueOnce(new Error('temporary failure'));
    const submitted = await client.places.import({input: 'gmaps:ChIJtest'});

    await waitForState(submitted.jobId, 'completed');
    expect(google.getMetadata).toHaveBeenCalledTimes(2);
    expect(await client.places.list()).toHaveLength(1);
  }, 20000);

  it('leaves no partial place after permanent metadata failure', async () => {
    google.getMetadata.mockRejectedValue(new Error('provider unavailable'));
    const submitted = await client.places.import({input: 'gmaps:ChIJtest'});
    const result = await waitForState(submitted.jobId, 'failed');

    expect(result.placeIds).toEqual([]);
    expect(result.error).toBeTruthy();
    expect(await client.places.list()).toEqual([]);
    await expect(
      client.places.import({input: 'https://evil.test/'}),
    ).rejects.toMatchObject({code: 'BAD_REQUEST'});
    await expect(client.places.getImportRun({jobId: randomUUID()})).rejects.toMatchObject(
      {
        code: 'NOT_FOUND',
      },
    );
  }, 20000);

  it('imports, lists, and deletes places through the actual CLI', async () => {
    await withPlacesCli(
      {fetch: app.fetch, port: 15189},
      async ({run: cli, json: cliJson}) => {
        const tag = await client.tags.create({name: 'favorite'});
        const submitted = await cliJson(
          'import',
          'gmaps:ChIJtest',
          '--tag',
          tag.name,
          '--tag',
          tag.id,
          '--tag-note',
          tag.name,
          'Order the Espresso',
          '--notes',
          'Try the espresso tonic',
        );

        await waitForState(submitted.jobId, 'completed');
        expect(await cliJson('import', 'runs', submitted.jobId)).toMatchObject({
          state: 'completed',
        });
        expect(await cliJson('import', 'runs')).toContainEqual(
          expect.objectContaining({jobId: submitted.jobId, state: 'completed'}),
        );
        expect(await cliJson('list')).toEqual([
          expect.objectContaining({userNote: 'Try the espresso tonic'}),
        ]);
        expect(await db.select().from(placeTags)).toMatchObject([
          {tagId: tag.id, note: 'Order the Espresso'},
        ]);
        const [saved] = await client.places.list();
        expect(
          await cliJson('tag', saved!.id, tag.name, '--notes', 'Updated note'),
        ).toMatchObject({
          tagId: tag.id,
          note: 'Updated note',
        });
        expect(await cliJson('untag', saved!.id, tag.id)).toMatchObject({
          removed: true,
        });
        expect(await db.select().from(placeTags)).toEqual([]);
        expect(await cliJson('delete', saved!.id)).toEqual({id: saved!.id});
        expect(await cliJson('list')).toEqual([]);
        await expect(cli('import', 'https://evil.test')).rejects.toMatchObject({code: 1});
      },
    );
  }, 20000);
});
