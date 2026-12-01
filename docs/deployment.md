# Deployment

## Development

```bash
pnpm typecheck
pnpm lint
pnpm format:check
pnpm test
```

Set `TEST_DATABASE_URL` to a PostGIS instance to run database integration tests.
CLI integration tests bind ports 15188–15191.

## Container

```bash
podman build -t places .
podman run --rm -v /etc/places.yaml:/etc/places.yaml:ro \
  ghcr.io/evanpurkhiser/places:latest          # server (runs migrations first)
```

Other commands from the image: `migrate`, `worker`.
Mount the YAML config read-only at `/etc/places.yaml`;
PostgreSQL + PostGIS runs separately.
Pushes to `main` publish `ghcr.io/evanpurkhiser/places:latest`.

## User management

Run the user commands from a root shell on the production server.
`list` reports each user's UUID and whether the user is the default.
Requests without an authorization header use the default user.
A fresh database seeds the default user as `admin`.

```bash
podman exec places-server /app/dockerStart.sh users list
podman exec places-server /app/dockerStart.sh users rename USER_ID NEW_USERNAME
podman exec places-server /app/dockerStart.sh users create vivian
podman exec places-server /app/dockerStart.sh users rotate-token USER_ID
podman exec places-server /app/dockerStart.sh users revoke-token USER_ID
```

For a development database,
use `pnpm --filter @places/server users --config PATH COMMAND`.
`rotate-token` prints the new bearer token once and replaces any previous token.
Store it in the client's credential store or token file.
Revoking a token preserves the user and existing attribution.

## Web catalog sync

Run Electric alongside Places
and set `catalog.electricUrl` in the Places server config.
Enable logical replication with `wal_level=logical`
and give Electric a connection that can publish `places`, `tags`, `namespaces`,
`place_tags`, `sources`, `place_sources`, `users`, and `place_saves`.
Persist Electric's shape storage across restarts
so browsers can resume their cursors.

Keep Electric's HTTP service private to the Places deployment.
Browsers access it through the authenticated Places catalog API.
The web app uses a compact catalog snapshot when Electric
or browser database storage is unavailable.

Enable HTTP/2 on the browser-facing proxy for live catalog sync.
For nginx, set `http2 on;` in the Places HTTPS server block.
HTTP/2 lets the catalog feeds and API requests share a connection.
