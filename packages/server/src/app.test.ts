import {afterEach, describe, expect, it, vi} from 'vitest';
import {z} from 'zod';

import {randomUUID} from 'node:crypto';
import {mkdtemp, mkdir, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {brotliCompressSync} from 'node:zlib';

import {createApp} from './app.ts';
import {configSchema} from './config.ts';
import type {Context} from './context.ts';
import {users} from './db/schema.ts';
import {testConfig} from './fixtures/config.ts';
import {createSelectContext} from './fixtures/context.ts';
import * as imports from './importers/index.ts';

const temporaryDirectories: string[] = [];

afterEach(async () => {
  vi.restoreAllMocks();

  const directoryRemovals = temporaryDirectories
    .splice(0)
    .map(directory => rm(directory, {recursive: true, force: true}));

  await Promise.all(directoryRemovals);
});

async function createWebRoot() {
  const root = await mkdtemp(path.join(tmpdir(), 'places-web-'));
  temporaryDirectories.push(root);

  await mkdir(path.join(root, 'assets'));
  await Promise.all([
    writeFile(path.join(root, 'index.html'), '<h1>Places</h1>'),
    writeFile(path.join(root, 'assets', 'app.js'), 'console.log("Places")'),
  ]);

  return root;
}

describe('web app', () => {
  it('serves the app at the root', async () => {
    const webRoot = await createWebRoot();
    const app = createApp({} as Context, {webRoot});
    const response = await app.request('/');

    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toContain('text/html');
    expect(response.headers.get('Cache-Control')).toBe('private, max-age=300');
    await expect(response.text()).resolves.toBe('<h1>Places</h1>');
  });

  it('serves compressed WebAssembly to browsers that support Brotli', async () => {
    const webRoot = await createWebRoot();
    const app = createApp({} as Context, {webRoot});
    const wasm = Buffer.from([0, 97, 115, 109, 1, 0, 0, 0]);
    const compressed = brotliCompressSync(wasm);
    const file = path.join(webRoot, 'assets', 'db.wasm');
    await writeFile(file, wasm);
    await writeFile(`${file}.br`, compressed);

    const response = await app.request('/assets/db.wasm', {
      headers: {'Accept-Encoding': 'gzip, br'},
    });

    expect(response.headers.get('Content-Type')).toContain('application/wasm');
    expect(response.headers.get('Content-Encoding')).toBe('br');
    expect(response.headers.get('Vary')).toContain('Accept-Encoding');
    expect(Buffer.from(await response.arrayBuffer())).toEqual(compressed);

    const plain = await app.request('/assets/db.wasm');
    expect(Buffer.from(await plain.arrayBuffer())).toEqual(wasm);
  });

  it('caches built assets indefinitely', async () => {
    const webRoot = await createWebRoot();
    const app = createApp({} as Context, {webRoot});
    const response = await app.request('/assets/app.js');

    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe(
      'public, max-age=31536000, immutable',
    );
  });
});

describe('API credentials', () => {
  it.each(['/api/imports', '/mcp', '/rpc/places/list'])(
    'rejects invalid credentials at %s instead of using the default user',
    async path => {
      const app = createApp({} as Context);
      const response = await app.request(path, {
        method: 'POST',
        headers: {Authorization: 'Basic wrong-scheme'},
      });

      expect(response.status).toBe(401);
      expect(response.headers.get('WWW-Authenticate')).toBe('Bearer');
    },
  );
});

describe('MCP endpoint', () => {
  const defaultUser = {id: randomUUID()};
  const context = createSelectContext([[users, [defaultUser]]]);
  const post = (app: ReturnType<typeof createApp>, body: unknown) =>
    app.request('/mcp', {
      method: 'POST',
      headers: {'content-type': 'application/json'},
      body: JSON.stringify(body),
    });

  it('publishes the centralized tool catalog', async () => {
    const app = createApp(context);
    const response = await post(app, {jsonrpc: '2.0', id: 1, method: 'tools/list'});
    const toolSchema = z.object({
      name: z.string(),
      inputSchema: z.object({
        properties: z.record(z.string(), z.unknown()).default({}),
      }),
      outputSchema: z
        .object({
          properties: z.record(z.string(), z.unknown()),
        })
        .optional(),
      annotations: z
        .object({
          readOnlyHint: z.boolean().optional(),
          destructiveHint: z.boolean().optional(),
        })
        .optional(),
    });

    const body = z
      .object({
        result: z.object({
          tools: z.array(toolSchema),
        }),
      })
      .parse(await response.json());

    expect(response.status).toBe(200);
    expect(body.result.tools.map(tool => tool.name)).toEqual([
      'namespaces_list',
      'namespaces_get',
      'namespaces_create',
      'namespaces_update',
      'namespaces_delete',
      'tags_list',
      'tags_get',
      'tags_create',
      'tags_update',
      'tags_delete',
      'places_update',
      'places_delete',
      'places_search_google',
      'places_tag',
      'places_untag',
      'places_list',
      'get_link',
      'places_sync_status',
      'places_import',
      'places_get_import_run',
      'places_list_import_runs',
      'query_describe',
      'list_users',
    ]);
    expect(
      body.result.tools.find(tool => tool.name === 'places_list')?.annotations,
    ).toMatchObject({readOnlyHint: true});
    expect(
      body.result.tools.find(tool => tool.name === 'tags_delete')?.annotations,
    ).toMatchObject({destructiveHint: true});
    expect(
      body.result.tools.find(tool => tool.name === 'places_delete')?.annotations,
    ).toMatchObject({destructiveHint: true});

    for (const tool of body.result.tools) {
      expect(undocumentedProperties(tool.inputSchema), tool.name).toEqual([]);

      if (tool.outputSchema) {
        expect(undocumentedProperties(tool.outputSchema), tool.name).toEqual([]);
      }
    }
  });

  it('calls the existing oRPC implementation', async () => {
    const app = createApp(context);
    const response = await post(app, {
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: {name: 'query_describe'},
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      result: {
        structuredContent: {
          attributes: expect.arrayContaining([
            expect.objectContaining({
              name: 'variant',
              appliesTo: 'place',
              allowedValues: ['normal', 'large', 'focused'],
            }),
            expect.objectContaining({
              name: 'color',
              appliesTo: 'place',
              namedValues: expect.arrayContaining(['blue']),
              examples: expect.arrayContaining([
                expect.objectContaining({query: 'tag[type.cafe]{color:red}'}),
              ]),
            }),
          ]),
          filters: expect.arrayContaining([expect.objectContaining({name: 'tag'})]),
        },
      },
    });
  });

  it('generates links using the configured public URL', async () => {
    const config = configSchema.parse({
      ...testConfig,
      database: {url: 'postgres://localhost/places'},
    });
    const response = await post(createApp({...context, config}), {
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: {name: 'get_link', arguments: {query: 'name["A & B"]'}},
    });

    expect(await response.json()).toMatchObject({
      result: {
        structuredContent: {
          url: 'https://maps.example.org/?q=name%5B%22A+%26+B%22%5D&zoom=true',
        },
      },
    });
  });

  const queuedImport = {
    jobId: '86289ff6-214e-4b6c-94be-cc239be4da55',
    importType: 'gmaps',
  } as const;
  const importRun = {
    ...queuedImport,
    state: 'created' as const,
    placeIds: [],
    error: null,
  };

  it.each([
    {
      name: 'places_import',
      args: {input: 'gmaps:ChIJtest'},
      output: queuedImport,
    },
    {
      name: 'places_get_import_run',
      args: {jobId: queuedImport.jobId},
      output: importRun,
    },
    {
      name: 'places_list_import_runs',
      args: {limit: 1},
      output: [importRun],
    },
  ])('serializes $name results as MCP content', async ({name, args, output}) => {
    const status = {...importRun, sourceId: null};
    vi.spyOn(imports, 'enqueueImport').mockResolvedValue(queuedImport);
    vi.spyOn(imports, 'getImportStatus').mockResolvedValue(status);
    vi.spyOn(imports, 'listImportStatuses').mockResolvedValue([status]);
    const app = createApp(context);

    const response = await post(app, {
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: {name, arguments: args},
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      result: {
        content: [{type: 'text', text: JSON.stringify(output)}],
        ...(!Array.isArray(output) && {structuredContent: output}),
      },
    });
  });
});

function undocumentedProperties(schema: unknown, path: string[] = []): string[] {
  if (!isRecord(schema)) {
    return [];
  }

  const properties = isRecord(schema.properties) ? schema.properties : {};
  const missing = Object.entries(properties).flatMap(([name, property]) => {
    const propertyPath = [...path, name];
    const description = isRecord(property) ? property.description : undefined;

    return [
      ...(typeof description === 'string' && description.length > 0
        ? []
        : [propertyPath.join('.')]),
      ...undocumentedProperties(property, propertyPath),
    ];
  });
  const nested = ['allOf', 'anyOf', 'oneOf'].flatMap(keyword => {
    const schemas = schema[keyword];
    return Array.isArray(schemas)
      ? schemas.flatMap(value => undocumentedProperties(value, path))
      : [];
  });

  return [...missing, ...nested, ...undocumentedProperties(schema.items, path)];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
