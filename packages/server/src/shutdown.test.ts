import {serve, upgradeWebSocket} from '@hono/node-server';
import {Hono} from 'hono';
import {expect, it} from 'vitest';
import {WebSocket, WebSocketServer} from 'ws';

import {once} from 'node:events';

import {closeServer} from './shutdown.ts';

it('closes active voice connections so HTTP shutdown can complete', async () => {
  const sockets = new WebSocketServer({noServer: true});
  const app = new Hono();
  app.get('/api/voice', c => upgradeWebSocket(c, {}));
  const server = serve({
    fetch: app.fetch,
    hostname: '127.0.0.1',
    port: 0,
    websocket: {server: sockets},
  });
  await once(server, 'listening');
  const address = server.address();

  if (!address || typeof address === 'string') {
    throw new Error('Expected a TCP address');
  }

  const client = new WebSocket(`ws://127.0.0.1:${address.port}/api/voice`);

  try {
    await once(client, 'open');
    const closed = once(client, 'close');
    const stopped = closeServer(server, sockets);

    const [code] = await closed;
    expect(code).toBe(1001);
    await stopped;
    expect(sockets.clients.size).toBe(0);
  } finally {
    client.terminate();
    server.close();
  }
});
