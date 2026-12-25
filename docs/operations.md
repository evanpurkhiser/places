# Operations

## Shared YAML settings

Define reusable values under `anchors` before referencing them.
Each setting validates the value it receives.

```yaml
anchors:
  excludedNamespaces: &excluded_namespaces [rating, trip]

google:
  tagging:
    excludedNamespaces: *excluded_namespaces

instagram:
  excludedNamespaces: *excluded_namespaces
```

## Background jobs

pg-boss runs three queues: `instagram-import`, `gmaps-import`, and `gmaps-sync`.
Workers run as a separate process:

```bash
pnpm server    # HTTP API
pnpm worker    # background jobs
```

Per-queue throughput is configured in the server YAML:

```yaml
workers:
  instagram-import:
    batchSize: 1
    concurrency: 1
  gmaps-import:
    batchSize: 1
    concurrency: 1
  gmaps-sync:
    batchSize: 1
    concurrency: 1
```

`concurrency` is the number of polling workers per queue per process;
each claims up to `batchSize` jobs.
Restart the worker after changing these.

## Sync

```bash
pnpm places sync
pnpm places sync --query 'tag[type.cafe]'
pnpm places sync-status JOB_ID
```

Sync queues a Google metadata refresh for each matching place.
The response reports `matched`, `queued`, `alreadyQueued`, and `jobIds`;
status ends as `updated`, `unchanged`, `missing`, or `superseded`.

## Google Maps import tagging

Configure `google.tagging` to classify new direct imports.
When enabled, the worker sends the full Google Place Details response,
including reviews and photo metadata, and the eligible tag catalog to OpenAI.
Personal notes and saved assignments stay local.
Instagram supplies its own tags.
Repeat imports, restores, and syncs preserve manual edits.

The worker applies the configured automatic tags even when classification fails.
Each tag in `google.tagging.alwaysApplyTags` must exist and be active.
Use `[]` to skip automatic tags.
Explicit tag notes take precedence over automatic assignments.

Omit `google.tagging` to import with caller-supplied tags only.
See [the example configuration](../packages/server/config.example.yaml)
for a sample prompt.
Use `excludedTags` and `excludedNamespaces` to restrict the choices available to
the model.

```yaml
google:
  apiKey: your-google-places-api-key
  tagging:
    alwaysApplyTags: [imported.needs-review]
    excludedTags: []
    excludedNamespaces: [rating]
    requiredNamespaces: [type]
    capture:
      model: gpt-5.6-luna
      reasoningEffort: medium
      timeoutMs: 30000
      instructions: Give explicit service details more weight than individual reviews.
```

## Instagram ingestion

Pasting an Instagram URL queues a job keyed by the post's shortcode.
It skips existing sources, scrapes the media, captures the places it mentions,
and atomically saves the source plus a batch of Google import jobs.
The worker needs `ffmpeg` and `ffprobe` on `PATH`.

```yaml
instagram:
  alwaysApplyTags: [status.needs-review]
  excludedTags: [favorite]
  excludedNamespaces: [rating]
  requiredNamespaces: [type]
  capture:
    model: gpt-5.6-luna
    reasoningEffort: medium
    instructions: Assign a type and evidence-supported atmosphere tags.
```

The OpenAI key lives at the top level, shared by model integrations:

```yaml
openai:
  key: your-openai-api-key
```

## HTTP API

- `/rpc` — typed oRPC API.
- `/mcp` — Streamable HTTP MCP for agents.
- `/health` — health check.
- `/api/imports` — `POST` a `{"url": ...}` to get a `jobId` and `importType`.
  Poll `GET /api/imports/ID` for `state`, `importType`, `placeIds`,
  `placeNames`, `error`, and `sourceId`.
