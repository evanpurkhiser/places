import {serveStatic} from '@hono/node-server/serve-static';
import {RPCHandler} from '@orpc/server/fetch';
import {ZodToJsonSchemaConverter} from '@orpc/zod';
import {Hono} from 'hono';
import {MCPHandler} from 'orpc-mcp/fetch';

import {fileURLToPath} from 'node:url';

import {api} from './api/index.ts';
import {identifyUser} from './auth.ts';
import type {Context, RequestContext} from './context.ts';
import {router} from './rpc/index.ts';

const defaultWebRoot = fileURLToPath(new URL('../../web/dist/', import.meta.url));

interface AppOptions {
  webRoot?: string;
}

export function createApp(context: Context, options: AppOptions = {}) {
  const app = new Hono<{Variables: RequestContext}>();
  const rpc = new RPCHandler(router);
  const mcp = new MCPHandler(router, {
    serverInfo: {name: 'places', version: '0.0.0'},
    instructions:
      'Search and manage saved places, tags, and tag namespaces. Place notes and tag assignment notes support Markdown. Use descriptive links and lists where helpful. Preserve existing formatting when editing notes.',
    converters: [new ZodToJsonSchemaConverter()],
  });
  const webRoot = options.webRoot ?? defaultWebRoot;

  app.use('*', async (c, next) => {
    c.set('config', context.config);
    c.set('db', context.db);
    c.set('jobs', context.jobs);
    c.set('google', context.google);
    await next();
  });

  app.get('/health', c => c.json({status: 'ok'}));
  app.use('/api/*', identifyUser);
  app.use('/mcp', identifyUser);
  app.use('/rpc/*', identifyUser);
  app.route('/api', api);
  app.post('/mcp', async c => {
    const {response} = await mcp.handle(c.req.raw, {context: c.var});

    return response ?? c.notFound();
  });
  app.use('/rpc/*', async (c, next) => {
    const {matched, response} = await rpc.handle(c.req.raw, {
      prefix: '/rpc',
      context: c.var,
    });

    if (matched) {
      return response;
    }

    return next();
  });

  app.use('/assets/*', async (c, next) => {
    c.header('Cache-Control', 'public, max-age=31536000, immutable');
    await next();
  });
  app.use('/assets/*', serveStatic({root: webRoot, precompressed: true}));
  app.get('/', async (c, next) => {
    c.header('Cache-Control', 'private, max-age=300');
    await next();
  });
  app.get('/', serveStatic({path: `${webRoot}/index.html`}));

  return app;
}
