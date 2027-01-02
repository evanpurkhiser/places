import {merge, object, or, seq} from '@optique/core/constructs';
import {message} from '@optique/core/message';
import {multiple, optional} from '@optique/core/modifiers';
import type {InferValue} from '@optique/core/parser';
import {argument, command, constant, option} from '@optique/core/primitives';
import {choice, integer, string} from '@optique/core/valueparser';
import {zod} from '@optique/zod';
import {createORPCClient} from '@orpc/client';
import {RPCLink} from '@orpc/client/fetch';
import type {Client} from '@places/common/contract';
import {namespace} from '@places/common/contract/namespace';
import {
  googleSearchQuery,
  importInput,
  place,
  placeSort,
  referenceLocation,
} from '@places/common/contract/place';
import {tag, tagIcon, tagReference} from '@places/common/contract/tag';
import {layerName} from '@places/common/layers';
import {z} from 'zod';

import {serverUrl} from './config.ts';
import {formatFilterDocs} from './filter-docs.ts';

const id = argument(zod(tag.shape.id, {metavar: 'ID', placeholder: ''}), {
  description: message`Tag UUID, shown by tags list or tags create.`,
});

const name = argument(zod(tag.shape.name, {metavar: 'NAME', placeholder: ''}), {
  description: message`Tag name or namespace.tag; trimmed and lowercased. The namespace must exist.`,
});

const placeId = argument(zod(place.shape.id, {metavar: 'PLACE_ID', placeholder: ''}), {
  description: message`Saved place UUID, shown by list or import runs.`,
});

const assignmentArguments = {
  placeId,
  tag: argument(zod(tagReference, {metavar: 'NAME_OR_ID', placeholder: ''}), {
    description: message`Existing tag name or UUID.`,
  }),
};

const tagIconOption = option(
  '--icon',
  zod(z.union([z.literal(''), tagIcon.shape.emoji]), {
    metavar: 'EMOJI',
    placeholder: '',
  }),
  {
    description: message`Emoji icon for the tag. An empty string clears it.`,
  },
);

const tagDescriptionOption = option('--description', string({metavar: 'TEXT'}), {
  description: message`Description of the tag. An empty string clears it.`,
});

const tagMetadata = {
  icon: optional(tagIconOption),
  description: optional(tagDescriptionOption),
};

const tagArchiveAction = or(
  object({
    archive: option('--archive', {
      description: message`Hide the tag from lists while keeping its assignments.`,
    }),
  }),
  object({
    unarchive: option('--unarchive', {
      description: message`Show the tag and its assignments in lists again.`,
    }),
  }),
);

const tagArchive = optional(tagArchiveAction);

const namespaceId = argument(zod(namespace.shape.id, {metavar: 'ID', placeholder: ''}), {
  description: message`Namespace UUID, shown by namespace list or namespace create.`,
});

const namespaceName = argument(
  zod(namespace.shape.name, {metavar: 'NAME', placeholder: ''}),
  {
    description: message`Namespace name; trimmed and lowercased. Colons are reserved.`,
  },
);

const namespaceIconOption = option(
  '--icon',
  zod(z.union([z.literal(''), tagIcon.shape.emoji]), {
    metavar: 'EMOJI',
    placeholder: '',
  }),
  {
    description: message`Emoji icon for the namespace. An empty string clears it.`,
  },
);

const namespaceDescriptionOption = option('--description', string({metavar: 'TEXT'}), {
  description: message`Description of the namespace. An empty string clears it.`,
});

const namespaceMetadata = {
  icon: optional(namespaceIconOption),
  description: optional(namespaceDescriptionOption),
};

const referenceLocationArgument = option(
  '--reference-location',
  zod(referenceLocation, {metavar: 'POINT', placeholder: ''}),
  {
    description: message`Define @ref using a place name or geographic point such as Union Square, NYC or point(-73.985, 40.726).`,
  },
);

const referenceLocationOption = optional(referenceLocationArgument);

const configOption = option('--config', string({metavar: 'PATH'}), {
  description: message`Path to the CLI YAML config.`,
});

const serverOption = option(
  '--server',
  zod(serverUrl, {metavar: 'URL', placeholder: ''}),
  {
    description: message`Places server URL; overrides the CLI config.`,
  },
);

const jobListOptions = or(
  object({
    jobId: argument(zod(z.uuid(), {metavar: 'JOB_ID', placeholder: ''}), {
      description: message`Import job UUID.`,
    }),
  }),
  object({
    limit: option('--limit', integer({metavar: 'COUNT', min: 1}), {
      description: message`Maximum runs to list.`,
    }),
  }),
);

const placeNotesOption = option('--notes', string({metavar: 'TEXT'}), {
  description: message`Markdown note for the place. Replaces the existing note. An empty string clears it.`,
});

const placeTagOption = option(
  '--tag',
  zod(tagReference, {metavar: 'NAME_OR_ID', placeholder: ''}),
  {
    description: message`Existing tag name or UUID. Repeat to apply multiple tags.`,
  },
);

const placeTagNoteOptions = seq(
  option('--tag-note', zod(tagReference, {metavar: 'NAME_OR_ID', placeholder: ''}), {
    description: message`Apply an existing tag with a Markdown note. Repeat for multiple tags. An empty note clears it.`,
  }),
  argument(string({metavar: 'NOTE'}), {
    description: message`Note for the preceding --tag-note tag. An empty string clears it.`,
  }),
);

const assignmentNotesOption = option('--notes', string({metavar: 'TEXT'}), {
  description: message`Markdown note for this tag assignment. Omit to preserve it. An empty string clears it.`,
});

const placeSortOption = option(
  '--sort',
  zod(placeSort, {metavar: 'ORDER', placeholder: ''}),
  {
    description: message`Order by name, distance from the reference location, recently-saved, or recently-recommended. Append -asc or -desc to set direction. Bare name and distance are ascending; bare recency sorts are descending.`,
  },
);

const placeQueryOption = option('--query', string({metavar: 'QUERY'}), {
  description: message`Filter places using tags, notes, and boolean expressions.`,
});

const layerOption = option('--layer', choice(layerName.options, {metavar: 'LAYER'}), {
  description: message`Layer to cache (transit). Defaults to all layers.`,
});

const syncQueryOption = option('--query', string({metavar: 'QUERY'}), {
  description: message`Sync only places matching this filter query.`,
});

export const parser = merge(
  object({
    config: optional(configOption),
    server: optional(serverOption),
  }),
  or(
    command(
      'search-gmaps',
      object({
        action: constant('search-gmaps'),
        query: argument(zod(googleSearchQuery, {metavar: 'QUERY', placeholder: ''}), {
          description: message`Keywords to search for; include a city or neighborhood.`,
        }),
      }),
      {description: message`Search Google Maps for places to add to Places.`},
    ),
    command(
      'docs',
      command('filter', object({action: constant('docs-filter')}), {
        description: message`Print the server's available filters, functions, types, map attributes, and examples.`,
      }),
      {description: message`Read documentation from the Places server.`},
    ),
    command(
      'import',
      or(
        command(
          'runs',
          object({
            action: constant('import-runs'),
            selection: optional(jobListOptions),
          }),
          {
            description: message`List recorded imports, or show one by job ID.`,
          },
        ),
        object({
          action: constant('import'),
          wait: option('--wait', {
            description: message`Wait for completion and return the import status with saved place IDs.`,
          }),
          notes: optional(placeNotesOption),
          tags: multiple(placeTagOption),
          tagNotes: multiple(placeTagNoteOptions),
          input: argument(zod(importInput, {metavar: 'INPUT', placeholder: ''}), {
            description: message`URL or provider reference to import. Supports Google Maps URLs, gmaps:<place_id>, and Instagram post or reel URLs.`,
          }),
        }),
      ),
      {
        description: message`Import places from a supported URL or provider reference. Returns an import type and job ID.`,
      },
    ),
    command(
      'tag',
      object({
        action: constant('place-tag'),
        ...assignmentArguments,
        notes: optional(assignmentNotesOption),
      }),
      {description: message`Apply a tag to a saved place, optionally updating its note.`},
    ),
    command(
      'untag',
      object({
        action: constant('place-untag'),
        ...assignmentArguments,
      }),
      {description: message`Remove a tag and its assignment note from a saved place.`},
    ),
    command('delete', object({action: constant('place-delete'), placeId}), {
      description: message`Remove a saved place while preserving its notes, tags, and sources.`,
    }),
    command(
      'list',
      object({
        action: constant('places-list'),
        sort: optional(placeSortOption),
        query: optional(placeQueryOption),
        referenceLocation: referenceLocationOption,
      }),
      {
        description: message`List saved places, optionally filtering and sorting the results.`,
      },
    ),
    command(
      'layers',
      command(
        'cache',
        object({
          action: constant('layers-cache'),
          layer: optional(layerOption),
          query: optional(placeQueryOption),
          referenceLocation: referenceLocationOption,
          force: option('--force', {
            description: message`Refresh tiles even when the cache is fresh.`,
          }),
          dryRun: option('--dry-run', {
            description: message`Preview the work without queuing jobs.`,
          }),
        }),
        {description: message`Cache map tiles containing matching saved places.`},
      ),
      {description: message`Manage map layers.`},
    ),
    command(
      'sync',
      object({
        action: constant('sync'),
        query: optional(syncQueryOption),
        referenceLocation: referenceLocationOption,
      }),
      {
        description: message`Queue a Google refresh for every matching saved place; defaults to all places.`,
      },
    ),
    command(
      'sync-status',
      object({
        action: constant('sync-status'),
        jobId: argument(zod(z.uuid(), {metavar: 'JOB_ID', placeholder: ''})),
      }),
      {description: message`Show a sync job's status and result.`},
    ),
    command(
      'namespace',
      or(
        command('list', object({action: constant('namespace-list')}), {
          description: message`List all namespaces sorted by name.`,
        }),
        command('get', object({action: constant('namespace-get'), id: namespaceId}), {
          description: message`Show a namespace by ID.`,
        }),
        command(
          'create',
          object({
            action: constant('namespace-create'),
            name: namespaceName,
            ...namespaceMetadata,
          }),
          {
            description: message`Create a namespace. Duplicate names are rejected.`,
          },
        ),
        command(
          'update',
          object({
            action: constant('namespace-update'),
            id: namespaceId,
            name: optional(namespaceName),
            ...namespaceMetadata,
          }),
          {
            description: message`Update a namespace's name, icon, or description, preserving its ID.`,
          },
        ),
        command(
          'delete',
          object({
            action: constant('namespace-delete'),
            id: namespaceId,
            force: option('--force', {
              description: message`Unlink tags and remove their namespace prefixes. Name collisions leave everything unchanged.`,
            }),
          }),
          {
            description: message`Delete a namespace.`,
          },
        ),
      ),
      {
        aliases: ['ns'],
        description: message`Create, browse, update, and delete tag namespaces.`,
      },
    ),
    command(
      'tags',
      or(
        command('list', object({action: constant('list')}), {
          description: message`List active tags sorted by name.`,
        }),
        command('get', object({action: constant('get'), id}), {
          description: message`Show a tag by ID.`,
        }),
        command('create', object({action: constant('create'), name, ...tagMetadata}), {
          description: message`Create a tag. Duplicate names are rejected.`,
        }),
        command(
          'update',
          object({
            action: constant('update'),
            id,
            name: optional(name),
            ...tagMetadata,
            archive: tagArchive,
          }),
          {
            description: message`Update a tag's name, icon, or description, preserving its ID and place associations.`,
          },
        ),
        command('delete', object({action: constant('delete'), id}), {
          description: message`Delete a tag and its associations. Saved places are preserved.`,
        }),
      ),
      {description: message`Create, browse, update, and delete tags for saved places.`},
    ),
  ),
);

export function createClient(server: string, token?: string): Client {
  const origin = server.replace(/\/$/, '');
  const headers = token ? {Authorization: `Bearer ${token}`} : undefined;
  return createORPCClient(new RPCLink({origin, url: '/rpc', headers}));
}

type CliArguments = InferValue<typeof parser>;

export function execute(args: CliArguments, client: Client) {
  switch (args.action) {
    case 'search-gmaps':
      return client.places.searchGoogle({query: args.query});
    case 'docs-filter':
      return client.query.describe().then(formatFilterDocs);
    case 'import':
      return importPlace(args, client);
    case 'place-tag':
      return client.places.tag({placeId: args.placeId, tag: args.tag, notes: args.notes});
    case 'place-untag':
      return client.places.untag({placeId: args.placeId, tag: args.tag});
    case 'place-delete':
      return client.places.delete({id: args.placeId});
    case 'places-list':
      return client.places.list({
        query: args.query,
        sort: placeSort.parse(args.sort ?? 'recently-saved'),
        referenceLocation: args.referenceLocation,
      });
    case 'layers-cache':
      return client.layers.cache({
        layer: args.layer,
        query: args.query,
        referenceLocation: args.referenceLocation,
        force: args.force,
        dryRun: args.dryRun,
      });
    case 'sync':
      return client.places.sync({
        query: args.query,
        referenceLocation: args.referenceLocation,
      });
    case 'sync-status':
      return client.places.syncStatus({jobId: args.jobId});
    case 'import-runs':
      return importRuns(args, client);
    default:
      return executeTagMetadataCommand(args, client);
  }
}

function executeTagMetadataCommand(
  args: Extract<
    CliArguments,
    {action: `namespace-${string}` | 'list' | 'get' | 'create' | 'update' | 'delete'}
  >,
  client: Client,
) {
  switch (args.action) {
    case 'namespace-list':
      return client.namespaces.list();
    case 'namespace-get':
      return client.namespaces.get({id: args.id});
    case 'namespace-create':
      return client.namespaces.create({
        name: args.name,
        icon: iconPayload(args.icon),
        description: args.description === '' ? null : args.description,
      });
    case 'namespace-update':
      return updateNamespace(args, client);
    case 'namespace-delete':
      return client.namespaces.delete({id: args.id, force: args.force});
    case 'list':
      return client.tags.list();
    case 'get':
      return client.tags.get({id: args.id});
    case 'create':
      return client.tags.create({
        name: args.name,
        icon: iconPayload(args.icon),
        description: args.description === '' ? null : args.description,
      });
    case 'update':
      return updateTag(args, client);
    case 'delete':
      return client.tags.delete({id: args.id});
  }
}

function importPlace(args: Extract<CliArguments, {action: 'import'}>, client: Client) {
  const pending = client.places.import({
    input: args.input,
    tags: [
      ...args.tags.map(tag => ({tag})),
      ...args.tagNotes.map(([tag, note]) => ({tag, note})),
    ],
    notes: args.notes,
  });

  return args.wait ? pending.then(({jobId}) => waitForImport(jobId, client)) : pending;
}

function importRuns(
  {selection}: Extract<CliArguments, {action: 'import-runs'}>,
  client: Client,
) {
  return selection && 'jobId' in selection
    ? client.places.getImportRun({jobId: selection.jobId})
    : client.places.listImportRuns({limit: selection?.limit ?? 50});
}

async function waitForImport(jobId: string, client: Client) {
  while (true) {
    const status = await client.places.getImportRun({jobId});

    if (status.state === 'completed') {
      return status;
    }

    if (status.state === 'failed' || status.state === 'cancelled') {
      throw new Error(`Import ${jobId} ${status.state}. ${status.error ?? ''}`.trim());
    }

    await new Promise(resolve => setTimeout(resolve, 1000));
  }
}

function updateTag(args: Extract<CliArguments, {action: 'update'}>, client: Client) {
  const archived = args.archive ? 'archive' in args.archive : undefined;

  if (
    args.name === undefined &&
    args.icon === undefined &&
    args.description === undefined &&
    archived === undefined
  ) {
    throw new Error('Provide a name, --icon, --description, --archive, or --unarchive.');
  }

  return client.tags.update({
    id: args.id,
    name: args.name,
    ...(archived === undefined ? {} : {archived}),
    icon: iconPayload(args.icon),
    description: args.description === '' ? null : args.description,
  });
}

function updateNamespace(
  args: Extract<CliArguments, {action: 'namespace-update'}>,
  client: Client,
) {
  if (
    args.name === undefined &&
    args.icon === undefined &&
    args.description === undefined
  ) {
    throw new Error('Provide a name, --icon, or --description.');
  }

  return client.namespaces.update({
    id: args.id,
    name: args.name,
    icon: iconPayload(args.icon),
    description: args.description === '' ? null : args.description,
  });
}

function iconPayload(emoji: string | undefined) {
  if (emoji === '') {
    return null;
  }

  return emoji === undefined ? undefined : {emoji};
}
