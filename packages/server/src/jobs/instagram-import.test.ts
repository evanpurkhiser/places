import {eq} from 'drizzle-orm';
import {migrate} from 'drizzle-orm/node-postgres/migrator';
import OpenAI from 'openai';
import {afterAll, beforeAll, beforeEach, describe, expect, it, vi} from 'vitest';

import {randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';

import {createApp} from '../app.ts';
import {hashToken} from '../auth.ts';
import {configSchema} from '../config.ts';
import {
  importRuns,
  places,
  placeSaves,
  placeSources,
  placeTags,
  sources,
  tags,
  users,
} from '../db/schema.ts';
import {temporaryDatabase} from '../fixtures/database.ts';
import {ImportUnavailableError, InvalidImportInputError} from '../importers/errors.ts';
import {importInstagramPost} from '../importers/import-instagram.ts';
import type {MediaImportDependencies} from '../importers/import-media.ts';
import {importPlace} from '../importers/import-place.ts';
import {enqueueImport, getImportStatus} from '../importers/index.ts';
import {
  recordImportCompleted,
  recordImportStarted,
  withImportRun,
} from '../importers/runs.ts';
import {createGooglePlaces} from '../services/google/index.ts';
import * as instagram from '../services/instagram/index.ts';
import * as media from '../services/media-import/index.ts';

import {
  registerImportWorker,
  importPayload as googleImportPayload,
  importQueue as googleQueue,
} from './gmaps-import.ts';
import {startJobs} from './index.ts';
import {
  enqueueInstagramImport,
  importQueue,
  registerInstagramImportWorker,
} from './instagram-import.ts';

vi.mock('../services/instagram/index.ts', async importOriginal => ({
  ...(await importOriginal<typeof instagram>()),
  scrapeInstagramPost: vi.fn(),
}));

vi.mock('../services/media-import/index.ts', async importOriginal => ({
  ...(await importOriginal<typeof media>()),
  prepareMediaPost: vi.fn(),
  capture: vi.fn(),
}));

const testUrl = process.env.TEST_DATABASE_URL;
const shortcode = 'ExamplePost';
const url = `https://www.instagram.com/p/${shortcode}/`;

const metadata = {
  externalId: 'ExamplePost',
  caption: 'Two neighborhood cafes',
  username: 'creator',
  postedAt: '2026-09-01T12:00:00.000Z',
  thumbnailUrl: 'https://cdn.example/cover.jpg',
};

describe.skipIf(!testUrl)('Instagram ingestion with PostgreSQL and pg-boss', () => {
  const {
    db,
    url: databaseUrl,
    create,
    close,
  } = temporaryDatabase('places_instagram', testUrl);
  const config = configSchema.parse({
    database: {url: databaseUrl.href},
    openai: {key: 'test'},
    instagram: {
      alwaysApplyTags: ['needs-review', 'imported'],
      excludedNamespaces: ['rating'],
      excludedTags: ['favorite', 'needs-review'],
      requiredNamespaces: [],
      capture: {model: 'test'},
    },
  });
  let defaultUserId: string;
  let jobs: Awaited<ReturnType<typeof startJobs>>;
  let dependencies: MediaImportDependencies;
  let captured: media.CaptureResult;
  let reviewTagId: string;
  let importedTagId: string;
  const dispose = vi.fn(async () => {});

  beforeAll(async () => {
    await create();
    await migrate(db, {
      migrationsFolder: fileURLToPath(new URL('../../drizzle', import.meta.url)),
    });
    const [defaultUser] = await db.select().from(users).where(eq(users.isDefault, true));
    defaultUserId = defaultUser!.id;
    jobs = await startJobs(databaseUrl.href);
    dependencies = {
      db,
      google: createGooglePlaces(),
      openai: new OpenAI({apiKey: config.openai.key}),
      ffmpeg: media.createFFmpeg(),
      config: config.instagram,
    };
  }, 30000);

  beforeEach(async () => {
    vi.restoreAllMocks();
    vi.clearAllMocks();
    await jobs.deleteAllJobs(googleQueue);
    await jobs.deleteAllJobs(importQueue);
    await db.delete(importRuns);
    await db.delete(places);
    await db.delete(sources);
    await db.delete(tags);
    const [tag, imported] = await db
      .insert(tags)
      .values([{name: 'needs-review'}, {name: 'imported'}])
      .returning();
    importedTagId = imported!.id;
    reviewTagId = tag!.id;
    captured = {
      metadata: {
        version: 1,
        model: 'test',
        prompt: 'Test prompt',
        searches: [],
        usage: {requests: 1, inputTokens: 10, outputTokens: 10, totalTokens: 20},
        options: {
          ...config.instagram.capture,
          excludedTags: [],
          excludedNamespaces: [],
          requiredNamespaces: [],
        },
      },
      source: {...metadata, description: 'A guide to two neighborhood cafes.'},
      places: ['first', 'second'].map(googlePlaceId => ({
        googlePlaceId,
        name: googlePlaceId,
        formattedAddress: 'NYC',
        googleMapsUrl: 'https://maps.google.com/',
        coordinates: {latitude: 40, longitude: -74},
        tagIds: [reviewTagId],
        description: `Visit ${googlePlaceId}`,
        evidence: 'Caption',
        matchReason: 'Exact name and address',
      })),
      unresolved: [{name: 'Unknown cafe', reason: 'No identifying details'}],
    };
    vi.mocked(instagram.scrapeInstagramPost).mockResolvedValue({...metadata, media: []});
    vi.mocked(media.prepareMediaPost).mockResolvedValue({
      ...metadata,
      media: [],
      [Symbol.asyncDispose]: dispose,
    });
    vi.mocked(media.capture).mockImplementation(() => {
      expect(dispose).not.toHaveBeenCalled();
      return Promise.resolve(captured);
    });
  });

  afterAll(async () => {
    await jobs?.stop();
    await close();
  });

  it('saves the source and dispatches all recommendations in one bulk insert', async () => {
    const insert = vi.spyOn(jobs, 'insert');
    const result = await importInstagramPost(jobs, dependencies, shortcode);
    expect(result).toMatchObject({skipped: false, unresolved: captured.unresolved});
    expect(result.jobIds).toHaveLength(2);
    expect(insert).toHaveBeenCalledTimes(1);
    expect(instagram.scrapeInstagramPost).toHaveBeenCalledWith(url, {
      signal: expect.any(AbortSignal),
    });
    expect(dispose).toHaveBeenCalledOnce();
    expect(await db.select().from(sources)).toMatchObject([
      {
        id: result.sourceId,
        type: 'instagram',
        externalId: metadata.externalId,
        url,
        description: captured.source.description,
        data: {caption: metadata.caption, username: metadata.username},
      },
    ]);
    const children = await jobs.findJobs(googleQueue);
    const payloads = children.map(job => googleImportPayload.parse(job.data));
    expect(payloads.map(payload => payload.googlePlaceId).sort()).toEqual([
      'first',
      'second',
    ]);
    const allPayloadsHaveTags = payloads.every(
      payload =>
        payload.tags.length === 2 &&
        payload.tags.some(tag => tag.tagId === reviewTagId) &&
        payload.tags.some(tag => tag.tagId === importedTagId),
    );

    expect(allPayloadsHaveTags).toBe(true);
    expect(payloads[0]!.source).toMatchObject({
      sourceId: result.sourceId,
      data: {evidence: 'Caption'},
    });
    expect(media.capture).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.objectContaining({
        tags: expect.arrayContaining([expect.objectContaining({id: reviewTagId})]),
      }),
      {
        ...config.instagram.capture,
        excludedTags: ['favorite', 'needs-review', 'imported'],
        excludedNamespaces: ['rating'],
        requiredNamespaces: [],
      },
      expect.any(AbortSignal),
      expect.objectContaining({name: 'Instagram'}),
    );
  });

  const context = () => ({
    db,
    jobs,
    google: dependencies.google,
    config,
    userId: defaultUserId,
  });

  async function dispatchImport(userId = defaultUserId) {
    const submitted = await enqueueImport(url, {...context(), userId});
    const [parent] = await jobs.fetch(importQueue);
    const job = await jobs.getJobById(importQueue, parent!.id);
    const result = await importInstagramPost(
      jobs,
      dependencies,
      shortcode,
      {tags: []},
      {id: parent!.id, requestedByUserId: userId},
    );
    await recordImportStarted(db, job!.id, 'instagram', job!.data);
    await recordImportCompleted(db, job!.id, result);
    await jobs.complete(importQueue, parent!.id, result);
    return {...submitted, ...result};
  }

  async function completePlace(jobId: string) {
    const job = await jobs.getJobById(googleQueue, jobId);
    const payload = googleImportPayload.parse(job!.data);
    const google = {
      ...dependencies.google,
      getMetadata: vi.fn().mockResolvedValue({
        id: payload.googlePlaceId,
        displayName: {text: payload.googlePlaceId},
        formattedAddress: 'NYC',
        location: {latitude: 40, longitude: -74},
        googleMapsUri: 'https://maps.google.com/',
        timeZone: 'America/New_York',
        hoursWeeklyOpen: [],
        businessStatus: 'OPERATIONAL',
        googleMetadata: {id: payload.googlePlaceId},
      }),
    };
    const result = await importPlace(
      db,
      google,
      payload.googlePlaceId,
      payload.tags,
      payload.notes,
      payload.source,
    );
    await recordImportStarted(db, jobId, 'gmaps', job!.data);
    await recordImportCompleted(db, jobId, result);
    await jobs.complete(googleQueue, jobId, result);
    return result.placeIds[0]!;
  }

  describe('Import requests', () => {
    it('reports recorded capture progress and cancellation', async () => {
      const submitted = await enqueueImport(url, context());
      expect(await getImportStatus(submitted.jobId, context())).toMatchObject({
        state: 'created',
        placeIds: [],
      });
      const [job] = await jobs.fetch(importQueue);
      await recordImportStarted(db, job!.id, 'instagram', job!.data);
      expect(await getImportStatus(submitted.jobId, context())).toMatchObject({
        state: 'active',
        placeIds: [],
      });
      await db
        .update(importRuns)
        .set({state: 'cancelled'})
        .where(eq(importRuns.id, submitted.jobId));
      expect(await getImportStatus(submitted.jobId, context())).toMatchObject({
        state: 'cancelled',
        error: expect.any(String),
      });
    });

    it('rejects unknown tags before enqueueing Instagram capture', async () => {
      await expect(enqueueImport(url, context(), [{tag: 'missing'}])).rejects.toThrow(
        InvalidImportInputError,
      );
      expect(await jobs.findJobs(importQueue)).toHaveLength(0);
    });

    it('rejects duplicate queued imports without losing their original options', async () => {
      await enqueueImport(url, context(), [{tag: 'imported'}]);
      await expect(
        enqueueImport(url, context(), [{tag: 'needs-review'}]),
      ).rejects.toThrow(ImportUnavailableError);
      const queued = await jobs.findJobs(importQueue);
      expect(queued).toHaveLength(1);
      expect(queued[0]!.data).toMatchObject({tags: [{tagId: importedTagId}]});
    });

    it('forwards explicit tags, tag notes, and place notes through the worker', async () => {
      const submitted = await enqueueImport(
        url,
        context(),
        [{tag: 'needs-review', note: 'Check this recommendation'}, {tag: importedTagId}],
        'From my saved posts',
      );
      expect(submitted.importType).toBe('instagram');
      const parent = await jobs.getJobById(importQueue, submitted.jobId);
      expect(parent!.data).toMatchObject({
        shortcode,
        tags: [
          {tagId: reviewTagId, note: 'Check this recommendation'},
          {tagId: importedTagId},
        ],
        notes: 'From my saved posts',
      });
      await registerInstagramImportWorker(
        jobs,
        dependencies,
        config.workers[importQueue],
      );
      try {
        await vi.waitFor(
          async () => {
            expect((await jobs.getJobById(importQueue, submitted.jobId))!.state).toBe(
              'completed',
            );
          },
          {timeout: 15000, interval: 100},
        );
      } finally {
        await jobs.offWork(importQueue);
      }
      const children = await jobs.fetch(googleQueue, {batchSize: 10});
      expect(children).toHaveLength(2);
      for (const child of children) {
        expect(googleImportPayload.parse(child.data)).toMatchObject({
          tags: [
            {tagId: reviewTagId, note: 'Check this recommendation'},
            {tagId: importedTagId},
          ],
          notes: 'From my saved posts',
        });
        await completePlace(child.id);
      }
      const expectedPlaces = expect.arrayContaining([
        expect.objectContaining({userNote: 'From my saved posts'}),
      ]);

      expect(await db.select().from(places)).toEqual(expectedPlaces);
      const expectedAssignments = expect.arrayContaining([
        expect.objectContaining({
          tagId: reviewTagId,
          note: 'Check this recommendation',
        }),
      ]);

      expect(await db.select().from(placeTags)).toEqual(expectedAssignments);
    });
  });

  describe('Child progress and saved users', () => {
    it('waits for every child and returns all saved place IDs', async () => {
      const submitted = await dispatchImport();
      expect(await getImportStatus(submitted.jobId, context())).toMatchObject({
        state: 'active',
        placeIds: [],
      });
      const children = await jobs.fetch(googleQueue, {batchSize: 10});
      const first = await completePlace(children[0]!.id);
      expect(await getImportStatus(submitted.jobId, context())).toMatchObject({
        state: 'active',
        placeIds: [first],
      });
      const second = await completePlace(children[1]!.id);
      expect(await getImportStatus(submitted.jobId, context())).toMatchObject({
        importType: 'instagram',
        state: 'completed',
        placeIds: expect.arrayContaining([first, second]),
        error: null,
      });
    });

    it.each(['failed', 'cancelled'] as const)(
      'reports a %s child with partial results',
      async state => {
        const submitted = await dispatchImport();
        const children = await jobs.fetch(googleQueue, {batchSize: 10});
        const saved = await completePlace(children[0]!.id);
        await db
          .update(importRuns)
          .set({state, error: 'Place unavailable'})
          .where(eq(importRuns.id, children[1]!.id));
        expect(await getImportStatus(submitted.jobId, context())).toMatchObject({
          state,
          placeIds: [saved],
          error: expect.any(String),
        });
      },
    );

    it('keeps child retries pending', async () => {
      const submitted = await dispatchImport();
      const [child] = await jobs.fetch(googleQueue);
      const job = await jobs.getJobById(googleQueue, child!.id);
      const failedImport = withImportRun(db, 'gmaps', () =>
        Promise.reject(new Error('Transient provider failure')),
      )(job!.data, job!);

      await expect(failedImport).rejects.toThrow('Transient provider failure');
      expect(await getImportStatus(submitted.jobId, context())).toMatchObject({
        state: 'active',
        error: 'Transient provider failure',
      });
    });

    it('keeps recorded child work pending after queue cleanup', async () => {
      const submitted = await dispatchImport();
      await jobs.deleteAllJobs(importQueue);
      await jobs.deleteAllJobs(googleQueue);
      expect(await getImportStatus(submitted.jobId, {db})).toMatchObject({
        state: 'active',
        placeIds: [],
        error: null,
      });
    });

    it('reports missing child records instead of claiming completion', async () => {
      const submitted = await dispatchImport();
      await db.delete(importRuns).where(eq(importRuns.type, 'gmaps'));
      expect(await getImportStatus(submitted.jobId, context())).toMatchObject({
        state: 'failed',
        error: expect.stringContaining('record is missing'),
      });
    });

    it('recovers pending jobs and saved places for a skipped capture', async () => {
      await dispatchImport();
      const [second] = await db
        .insert(users)
        .values({username: 'repeat-saver'})
        .returning();
      const repeat = await dispatchImport(second!.id);
      expect(repeat.skipped).toBe(true);
      expect(await getImportStatus(repeat.jobId, context())).toMatchObject({
        state: 'active',
      });
      const children = await jobs.fetch(googleQueue, {batchSize: 10});
      const saved = await Promise.all(children.map(child => completePlace(child.id)));
      const saves = await db.select().from(placeSaves);
      expect(saves).toHaveLength(4);
      for (const placeId of saved) {
        expect(
          new Set(
            saves.filter(save => save.placeId === placeId).map(save => save.userId),
          ),
        ).toEqual(new Set([defaultUserId, second!.id]));
      }
      expect(await getImportStatus(repeat.jobId, context())).toMatchObject({
        state: 'completed',
        placeIds: expect.arrayContaining(saved),
      });
      await jobs.deleteAllJobs(googleQueue);
      expect(await getImportStatus(repeat.jobId, context())).toMatchObject({
        state: 'completed',
        placeIds: expect.arrayContaining(saved),
      });
      expect(await db.select().from(placeSources)).toHaveLength(2);
    expect(media.capture).toHaveBeenCalledOnce();
    });

    it('completes an import with no matched places', async () => {
      captured.places = [];
      const submitted = await dispatchImport();
      expect(await getImportStatus(submitted.jobId, context())).toMatchObject({
        state: 'completed',
        placeIds: [],
      });
    });

    it('attributes tokenless imports and older jobs to the current default user', async () => {
      const [otherUser] = await db
        .insert(users)
        .values({username: 'new-default'})
        .returning({id: users.id});
      const nextDefaultId = otherUser!.id;
      const designateDefault = (id: string) =>
        db.transaction(async tx => {
          await tx.update(users).set({isDefault: false}).where(eq(users.isDefault, true));
          await tx.update(users).set({isDefault: true}).where(eq(users.id, id));
        });
      await designateDefault(nextDefaultId);

      try {
        const app = createApp(context());
        const response = await app.request('/api/imports', {
          method: 'POST',
          headers: {'Content-Type': 'application/json'},
          body: JSON.stringify({url}),
        });

        expect(response.status).toBe(202);
        const {jobId} = await response.json();
        const [run] = await db.select().from(importRuns).where(eq(importRuns.id, jobId));
        expect(run?.requestedByUserId).toBe(nextDefaultId);

        const olderJob = await recordImportStarted(db, randomUUID(), 'gmaps', {});
        expect(olderJob.requestedByUserId).toBe(nextDefaultId);
      } finally {
        await designateDefault(defaultUserId);
      }
    });
  });

  describe('Capture records', () => {
    it('retains capture metadata, child results, and unresolved mentions after queue cleanup', async () => {
      vi.spyOn(dependencies.google, 'getMetadata').mockImplementation(id =>
        Promise.resolve({
          id,
          displayName: {text: id},
          formattedAddress: 'NYC',
          location: {latitude: 40, longitude: -74},
          googleMapsUri: 'https://maps.google.com/',
          timeZone: 'America/New_York',
          hoursWeeklyOpen: [],
          businessStatus: 'OPERATIONAL',
          googleMetadata: {id},
        }),
      );
      async function submitAuthenticatedImport() {
        const token = 'test-vivian-token';
        const [user] = await db
          .insert(users)
          .values({username: 'vivian', tokenHash: hashToken(token)})
          .returning({id: users.id});
        const app = createApp(context());
        const response = await app.request('/api/imports', {
          method: 'POST',
          headers: {Authorization: `Bearer ${token}`, 'Content-Type': 'application/json'},
          body: JSON.stringify({url}),
        });
        expect(response.status).toBe(202);
        const submitted = await response.json();
        return {user, submitted};
      }

      async function waitForCaptureAndChildren() {
        await registerInstagramImportWorker(
          jobs,
          dependencies,
          config.workers[importQueue],
        );
        await registerImportWorker(jobs, dependencies, config.workers[googleQueue]);

        try {
          await vi.waitFor(
            async () => {
              const runs = await db.select().from(importRuns);
              expect(runs).toHaveLength(3);
              expect(runs.every(run => run.state === 'completed')).toBe(true);
            },
            {timeout: 15000, interval: 100},
          );
        } finally {
          await jobs.offWork(importQueue);
          await jobs.offWork(googleQueue);
        }
      }

      const {user, submitted} = await submitAuthenticatedImport();
      await waitForCaptureAndChildren();

      const runs = await db.select().from(importRuns);
      const parent = runs.find(run => run.id === submitted.jobId)!;
      expect(parent).toMatchObject({
        sourceId: expect.any(String),
        attempts: 1,
        startedAt: expect.any(Date),
        finishedAt: expect.any(Date),
        output: {captured, unresolved: captured.unresolved},
      });
      expect(runs.every(run => run.sourceId === parent.sourceId)).toBe(true);
      expect(runs.map(run => run.requestedByUserId)).toEqual([
        user!.id,
        user!.id,
        user!.id,
      ]);

      async function verifySavesForBothUsers(userId: string) {
        const saves = await db.select().from(placeSaves);
        expect(saves.map(save => save.userId)).toEqual([userId, userId]);
        await dispatchImport();
        const additionalSaves = await db
          .select()
          .from(placeSaves)
          .where(eq(placeSaves.userId, defaultUserId));
        expect(new Set(additionalSaves.map(save => save.placeId))).toEqual(
          new Set(saves.map(save => save.placeId)),
        );
      }

      await verifySavesForBothUsers(user!.id);
      await jobs.deleteAllJobs(importQueue);
      await jobs.deleteAllJobs(googleQueue);
      expect(await db.select().from(importRuns)).toEqual(expect.arrayContaining(runs));
      const status = await getImportStatus(submitted.jobId, {db});
      expect(status).toMatchObject({state: 'completed', error: null});
      expect(status.placeIds).toHaveLength(2);
      for (const child of runs.filter(run => run.type === 'gmaps')) {
        expect(await getImportStatus(child.id, {db})).toMatchObject({
          state: 'completed',
          placeIds: expect.any(Array),
          error: null,
        });
      }
    });

    it('records extraction before the parent job acknowledges completion', async () => {
      const submitted = await enqueueImport(url, context());
      const first = await importInstagramPost(
        jobs,
        dependencies,
        shortcode,
        {tags: []},
        {id: submitted.jobId, requestedByUserId: defaultUserId},
      );
      const runs = await db.select().from(importRuns);
      const parent = runs.find(item => item.id === submitted.jobId);
      expect(parent).toMatchObject({
        sourceId: first.sourceId,
        state: 'created',
        output: {captured},
      });
      await registerInstagramImportWorker(
        jobs,
        dependencies,
        config.workers[importQueue],
      );

      try {
        await vi.waitFor(
          async () => {
            const recorded = await db.select().from(importRuns);
            expect(recorded.find(run => run.id === submitted.jobId)).toMatchObject({
              state: 'completed',
              sourceId: first.sourceId,
              output: {captured},
            });
          },
          {timeout: 15000, interval: 100},
        );
      } finally {
        await jobs.offWork(importQueue);
      }

    expect(media.capture).toHaveBeenCalledOnce();
    });

    it('retains a failed capture without requiring a source', async () => {
      vi.mocked(instagram.scrapeInstagramPost).mockRejectedValue(
        new Error('Post unavailable'),
      );
      const id = await jobs.send(importQueue, {shortcode, tags: []}, {retryLimit: 0});
      await registerInstagramImportWorker(
        jobs,
        dependencies,
        config.workers[importQueue],
      );

      try {
        await vi.waitFor(
          async () => {
            expect(await db.select().from(importRuns)).toMatchObject([
              {
                id,
                state: 'failed',
                sourceId: null,
                error: 'Post unavailable',
                attempts: 1,
              },
            ]);
          },
          {timeout: 15000, interval: 100},
        );
      } finally {
        await jobs.offWork(importQueue);
      }

      await jobs.deleteAllJobs(importQueue);
      expect(await db.select().from(importRuns)).toMatchObject([
        {id, state: 'failed', sourceId: null, error: 'Post unavailable'},
      ]);
      expect(await getImportStatus(id!, {db})).toMatchObject({
        state: 'failed',
        placeIds: [],
        error: 'Post unavailable',
      });
    });
  });

  describe('Worker behavior', () => {
    it('supports an empty list of automatic tags', async () => {
      await importInstagramPost(
        jobs,
        {...dependencies, config: {...dependencies.config, alwaysApplyTags: []}},
        shortcode,
      );
      const children = await jobs.findJobs(googleQueue);
      expect(children).toHaveLength(2);
      for (const job of children) {
        expect(googleImportPayload.parse(job.data).tags).toEqual([{tagId: reviewTagId}]);
      }
    });

    it('passes explicit tags and notes from the queued post to each place import', async () => {
      const options = {
        tags: [{tagId: reviewTagId, note: 'Check this recommendation'}],
        notes: 'From my saved posts',
      };
      const id = await enqueueInstagramImport(jobs, db, url, options);
      await registerInstagramImportWorker(
        jobs,
        dependencies,
        config.workers[importQueue],
      );

      try {
        await vi.waitFor(
          async () => {
            expect((await jobs.getJobById(importQueue, id!))!.state).toBe('completed');
          },
          {timeout: 15000, interval: 100},
        );

        const children = await jobs.findJobs(googleQueue);
        expect(children).toHaveLength(2);

        for (const child of children) {
          expect(googleImportPayload.parse(child.data)).toMatchObject({
            tags: [
              {tagId: reviewTagId, note: 'Check this recommendation'},
              {tagId: importedTagId},
            ],
            notes: options.notes,
          });
        }
      } finally {
        await jobs.offWork(importQueue);
      }
    });

    it('skips existing sources before scraping, preparation, or capture', async () => {
      const [source] = await db
        .insert(sources)
        .values({type: 'instagram', externalId: metadata.externalId})
        .returning();
      expect(await importInstagramPost(jobs, dependencies, shortcode)).toMatchObject({
        sourceId: source!.id,
        skipped: true,
        jobIds: [],
      });
      expect(instagram.scrapeInstagramPost).not.toHaveBeenCalled();
    expect(media.prepareMediaPost).not.toHaveBeenCalled();
    expect(media.capture).not.toHaveBeenCalled();
    });

    it('rolls back source and queued jobs together and permits a retry', async () => {
      const insert = jobs.insert.bind(jobs);
      vi.spyOn(jobs, 'insert').mockImplementationOnce(async (...args) => {
        await insert(...args);
        expect(await db.select().from(sources)).toEqual([]);
        expect(await jobs.findJobs(googleQueue)).toEqual([]);
        throw new Error('Dispatch failed before commit');
      });
      await expect(importInstagramPost(jobs, dependencies, shortcode)).rejects.toThrow(
        'Dispatch failed',
      );
      expect(await db.select().from(sources)).toEqual([]);
      expect(await jobs.findJobs(googleQueue)).toEqual([]);
      dispose.mockClear();
      expect(await importInstagramPost(jobs, dependencies, shortcode)).toMatchObject({
        skipped: false,
      });
      expect(await jobs.findJobs(googleQueue)).toHaveLength(2);
    });

    it('retains a source and unresolved mentions when no places match', async () => {
      captured.places = [];
      const insert = vi.spyOn(jobs, 'insert');
      expect(await importInstagramPost(jobs, dependencies, shortcode)).toMatchObject({
        jobIds: [],
        unresolved: captured.unresolved,
      });
      expect(insert).not.toHaveBeenCalled();
      expect(await db.select().from(sources)).toHaveLength(1);
    });

    it('rejects a missing automatic tag before making paid provider calls', async () => {
      await db.delete(tags);
      await expect(importInstagramPost(jobs, dependencies, shortcode)).rejects.toThrow(
        'automatic tag does not exist',
      );
      expect(instagram.scrapeInstagramPost).not.toHaveBeenCalled();
    });

    it('disposes media after capture failures without creating a source', async () => {
    vi.mocked(media.capture).mockRejectedValueOnce(new Error('Capture failed'));
      await expect(importInstagramPost(jobs, dependencies, shortcode)).rejects.toThrow(
        'Capture failed',
      );
      expect(dispose).toHaveBeenCalledOnce();
      expect(await db.select().from(sources)).toEqual([]);
    });

    it('dispatches only once if concurrent captures reach source creation', async () => {
    vi.mocked(media.capture).mockResolvedValue(captured);
      const results = await Promise.all([
        importInstagramPost(jobs, dependencies, shortcode),
        importInstagramPost(jobs, dependencies, shortcode),
      ]);
      expect(results.map(result => result.skipped).toSorted()).toEqual([false, true]);
      expect(await db.select().from(sources)).toHaveLength(1);
      expect(await jobs.findJobs(googleQueue)).toHaveLength(2);
    });

    it('queues the same post for two users', async () => {
      const [second] = await db
        .insert(users)
        .values({username: 'queued-saver'})
        .returning();
      const first = await enqueueInstagramImport(jobs, db, url, undefined, defaultUserId);
      const repeat = await enqueueInstagramImport(jobs, db, url, undefined, second!.id);

      expect(first).toEqual(expect.any(String));
      expect(repeat).toEqual(expect.any(String));
      expect(repeat).not.toBe(first);
    });

    it('deduplicates different share URLs for the same queued post', async () => {
      const first = await enqueueInstagramImport(jobs, db, url);
      const duplicate = await enqueueInstagramImport(
        jobs,
        db,
        'https://instagram.com/reel/ExamplePost/?igsh=test',
      );
      expect(first).toEqual(expect.any(String));
      expect(duplicate).toBeNull();
      expect(await db.select().from(importRuns)).toMatchObject([
        {id: first, type: 'instagram', state: 'created', input: {shortcode}},
      ]);
      const queued = await jobs.findJobs(importQueue);
      expect(queued).toHaveLength(1);
      expect(queued[0]!.data).toEqual({shortcode});
    });

    it('registers a worker that captures and dispatches queued posts', async () => {
      await registerInstagramImportWorker(
        jobs,
        dependencies,
        config.workers[importQueue],
      );
      try {
        const id = await enqueueInstagramImport(jobs, db, url);
        await vi.waitFor(
          async () => {
            const [job] = await jobs.findJobs(importQueue, {id: id!});
            expect(job?.state).toBe('completed');
            expect(job?.output).toMatchObject({
              skipped: false,
              jobIds: expect.any(Array),
            });
          },
          {timeout: 15000, interval: 100},
        );
      } finally {
        await jobs.offWork(importQueue);
      }
    });
  });
});
