import {beforeEach, describe, expect, it, vi} from 'vitest';

import {randomUUID} from 'node:crypto';

import {places, users} from '../db/schema.ts';
import {createSelectContext} from '../fixtures/context.ts';
import {ImportNotFoundError} from '../importers/errors.ts';

const importers = vi.hoisted(() => ({
  enqueueImport: vi.fn(),
  getImportStatus: vi.fn(),
}));

vi.mock('../importers/index.ts', () => importers);

const {createApp} = await import('../app.ts');
const defaultUser = {id: randomUUID()};
const context = createSelectContext([[users, [defaultUser]]]);

describe('import HTTP API', () => {
  beforeEach(() => vi.resetAllMocks());

  it('queues an import', async () => {
    const jobId = randomUUID();
    importers.enqueueImport.mockResolvedValue({jobId, importType: 'instagram'});
    const app = createApp(context);
    const response = await app.request('http://places.test/api/imports', {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({url: 'https://www.instagram.com/p/example/'}),
    });

    expect(response.status).toBe(202);
    await expect(response.json()).resolves.toEqual({
      jobId,
      importType: 'instagram',
    });
    expect(importers.enqueueImport).toHaveBeenCalledExactlyOnceWith(
      'https://www.instagram.com/p/example/',
      expect.objectContaining({userId: defaultUser.id}),
    );
  });

  it('rejects an unknown bearer token', async () => {
    const app = createApp(createSelectContext([[users, []]]));
    const response = await app.request('/api/imports', {
      method: 'POST',
      headers: {Authorization: 'Bearer unknown-token'},
    });

    expect(response.status).toBe(401);
    expect(importers.enqueueImport).not.toHaveBeenCalled();
  });

  it('returns import status with its source ID and place names', async () => {
    const jobId = randomUUID();
    const sourceId = randomUUID();
    const placeIds = [randomUUID(), randomUUID()];
    const savedPlaces = [
      {id: placeIds[1], name: 'Second Place'},
      {id: placeIds[0], name: 'First Place'},
    ];
    const statusContext = createSelectContext([
      [users, [defaultUser]],
      [places, savedPlaces],
    ]);
    importers.getImportStatus.mockResolvedValue({
      jobId,
      importType: 'instagram',
      sourceId,
      state: 'completed',
      placeIds,
      error: null,
    });
    const app = createApp(statusContext);
    const response = await app.request(`/api/imports/${jobId}`);

    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    await expect(response.json()).resolves.toEqual({
      jobId,
      importType: 'instagram',
      sourceId,
      state: 'completed',
      placeIds,
      placeNames: ['First Place', 'Second Place'],
      error: null,
    });
    expect(importers.getImportStatus).toHaveBeenCalledExactlyOnceWith(
      jobId,
      expect.objectContaining({db: statusContext.db, userId: defaultUser.id}),
    );
  });

  it('rejects invalid requests before importing', async () => {
    const app = createApp(context);
    const response = await app.request('/api/imports', {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({url: ''}),
    });

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      error: 'A valid URL is required.',
    });
    expect(importers.enqueueImport).not.toHaveBeenCalled();
  });

  it('returns API errors as HTTP errors', async () => {
    const jobId = randomUUID();
    importers.getImportStatus.mockRejectedValue(
      new ImportNotFoundError('Import not found.'),
    );
    const app = createApp(context);
    const response = await app.request(`/api/imports/${jobId}`);

    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toEqual({error: 'Import not found.'});
  });
});

describe('catalog shape proxy', () => {
  it('keeps an invalidated shape on the authenticated proxy', async () => {
    const app = createApp({
      ...context,
      config: {...context.config, catalog: {electricUrl: 'http://electric.test'}},
    });
    const mustRefetchResponse = Response.json([{headers: {control: 'must-refetch'}}], {
      status: 409,
      headers: {
        'electric-handle': 'new-handle',
        location: 'http://electric.test/v1/shape?handle=new-handle',
      },
    });

    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(mustRefetchResponse);

    try {
      const response = await app.request(
        '/api/catalog/shape/namespaces?handle=old-handle&offset=0_0',
      );
      expect(response.status).toBe(409);
      expect(response.headers.get('electric-handle')).toBe('new-handle');
      expect(response.headers.get('location')).toBe('/api/catalog/shape/namespaces');
      await expect(response.json()).resolves.toEqual([
        {headers: {control: 'must-refetch'}},
      ]);
    } finally {
      fetch.mockRestore();
    }
  });

  it('includes opening hours and their time zone in the places shape', async () => {
    const app = createApp({
      ...context,
      config: {...context.config, catalog: {electricUrl: 'http://electric.test'}},
    });
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json([]));

    try {
      const response = await app.request('/api/catalog/shape/places?offset=-1');
      expect(response.status).toBe(200);
      expect(fetch).toHaveBeenCalledTimes(1);
      const [url] = fetch.mock.calls[0]!;
      expect(new URL(String(url)).searchParams.get('columns')?.split(',')).toEqual(
        expect.arrayContaining(['business_status', 'time_zone', 'hours_weekly_open']),
      );
    } finally {
      fetch.mockRestore();
    }
  });

  it('uses the public user projection for an authenticated catalog request', async () => {
    const app = createApp({
      ...context,
      config: {...context.config, catalog: {electricUrl: 'http://electric.test'}},
    });
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json([]));

    try {
      const response = await app.request(
        '/api/catalog/shape/users?offset=-1&columns=token_hash',
      );
      expect(response.status).toBe(200);
      expect(fetch).toHaveBeenCalledExactlyOnceWith(
        new URL(
          'http://electric.test/v1/shape?offset=-1&table=users&columns=id%2Cusername',
        ),
        expect.objectContaining({redirect: 'manual'}),
      );
    } finally {
      fetch.mockRestore();
    }
  });
});
