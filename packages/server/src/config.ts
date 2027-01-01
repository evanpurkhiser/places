import {parse} from 'yaml';
import {z} from 'zod';

import {readFile} from 'node:fs/promises';
import {parseArgs} from 'node:util';

import {googleTaggingConfig} from './config/google.ts';
import {instagramConfig} from './config/instagram.ts';

/**
 * Define per-queue throughput with a queue-specific concurrency default.
 */
const workerQueue = (concurrency: number) =>
  z
    .strictObject({
      batchSize: z
        .number()
        .int()
        .positive()
        .default(1)
        .describe('Jobs claimed per polling worker; jobs in a batch run concurrently.'),
      concurrency: z
        .number()
        .int()
        .positive()
        .default(concurrency)
        .describe('Independent polling workers for this queue in each process.'),
    })
    .prefault({});

export const workersConfig = z
  .strictObject({
    'gmaps-import': workerQueue(1),
    'gmaps-sync': workerQueue(1),
    'instagram-import': workerQueue(1),
  })
  .prefault({});

export type WorkerQueueConfig = z.infer<typeof workersConfig>['gmaps-sync'];

export const configSchema = z.strictObject({
  overpassUrl: z
    .url({protocol: /^https?$/})
    .default('https://overpass.private.coffee/api/interpreter'),
  google: z
    .strictObject({
      tagging: googleTaggingConfig.optional(),
      apiKey: z
        .string()
        .trim()
        .min(1)
        .optional()
        .describe(
          'Google Places API (New) key; required for imports and place name resolution.',
        ),
    })
    .prefault({})
    .describe('Google Places integration.'),
  openai: z
    .strictObject({
      key: z
        .string()
        .trim()
        .min(1)
        .describe(
          'OpenAI API key shared by Google Maps tagging and Instagram ingestion.',
        ),
    })
    .describe('OpenAI integration.'),
  instagram: instagramConfig,
  workers: workersConfig,
  server: z
    .strictObject({
      publicUrl: z
        .url({protocol: /^https?$/, normalize: true})
        .refine(value => {
          const url = URL.parse(value);
          return url !== null && value === url.origin + url.pathname;
        }, 'Use a public URL without credentials, query parameters or a fragment.')
        .describe('Public base URL of the Places web app.'),
      host: z.string().default('127.0.0.1').describe('Network address to listen on.'),
      port: z
        .number()
        .int()
        .min(0)
        .max(65535)
        .default(5188)
        .describe('TCP port to listen on; 0 selects an available port.'),
    })
    .describe('HTTP server settings.'),
  database: z
    .strictObject({
      url: z
        .url({protocol: /^postgres(ql)?$/})
        .describe('PostgreSQL connection URL, including credentials and database name.'),
    })
    .describe('Database connection settings.'),
  catalog: z
    .strictObject({
      electricUrl: z.url({protocol: /^https?$/}),
    })
    .optional(),
});

// YAML resolves aliases before validation. Each setting validates its own value.
const configFileSchema = configSchema.extend({
  anchors: z.record(z.string(), z.unknown()).optional(),
});

export type Config = z.infer<typeof configSchema>;

export async function loadConfig(args = process.argv.slice(2)): Promise<Config> {
  const {values} = parseArgs({
    args,
    options: {config: {type: 'string'}},
  });
  return readConfig(values.config);
}

export async function readConfig(path = 'config.yaml'): Promise<Config> {
  const result = configFileSchema.safeParse(
    parse(await readFile(path, 'utf8'), {prettyErrors: false}),
  );

  if (!result.success) {
    // Report paths and validation messages without including secret values.
    throw new Error(
      result.error.issues
        .map(issue => `${issue.path.join('.')}: ${issue.message}`)
        .join('\n'),
    );
  }

  delete result.data.anchors;
  return result.data;
}
