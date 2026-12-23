import {serve} from '@hono/node-server';
import {WebSocketServer} from 'ws';

import {createApp} from './app.ts';
import {loadConfig} from './config.ts';
import {createDatabase} from './db/index.ts';
import {startJobs} from './jobs/index.ts';
import {createGooglePlaces} from './services/google/index.ts';
import {closeServer} from './shutdown.ts';

const config = await loadConfig();
const db = createDatabase(config.database.url);
const jobs = await startJobs(config.database.url);
const google = createGooglePlaces(config.google.apiKey);

const sockets = new WebSocketServer({noServer: true, maxPayload: 64000});

const server = serve(
  {
    fetch: createApp({db, config, jobs, google}).fetch,
    hostname: config.server.host,
    websocket: {server: sockets},
    port: config.server.port,
  },
  info => {
    console.log(`Places API listening on http://${info.address}:${info.port}`);
  },
);

function shutdown() {
  void closeServer(server, sockets)
    .then(() => jobs.stop())
    .finally(() => db.$client.end());
}

process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
