import type {ServerType} from '@hono/node-server';
import type {WebSocketServer} from 'ws';

export async function closeServer(server: ServerType, sockets: WebSocketServer) {
  // Reject pending upgrades and bound the close handshake for unresponsive peers.
  const drained = new Promise<void>(resolve => sockets.close(() => resolve()));
  const stopped = new Promise<void>(resolve => server.close(() => resolve()));

  sockets.clients.forEach(client => client.close(1001, 'Server shutting down'));

  const deadline = setTimeout(() => {
    sockets.clients.forEach(client => client.terminate());
  }, 2000).unref();

  await Promise.all([drained, stopped]);
  clearTimeout(deadline);
}
