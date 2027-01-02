import {oc} from '@orpc/contract';
import {z} from 'zod';

import {layerName} from '../layers.ts';

import {queryErrorData, queryInput} from './place.ts';

const cacheInput = queryInput.extend({
  layer: layerName.optional(),
  force: z.boolean().default(false),
  dryRun: z.boolean().default(false),
});

const cacheResult = z.object({
  matched: z.int(),
  tiles: z.int(),
  fresh: z.int(),
  alreadyQueued: z.int(),
  queued: z.int(),
  wouldQueue: z.int(),
});

export const layerContract = {
  cache: oc
    .errors({
      BAD_REQUEST: {message: 'Invalid place query.', data: queryErrorData},
    })
    .input(cacheInput)
    .output(cacheResult),
};
