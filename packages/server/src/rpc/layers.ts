import {implement} from '@orpc/server';
import {contract} from '@places/common/contract';

import type {RequestContext} from '../context.ts';
import {queueLayerTiles} from '../jobs/layers.ts';

import {queryPredicate} from './places.ts';

const api = implement(contract.layers).$context<RequestContext>();

export const layerRouter = api.router({
  cache: api.cache.handler(async ({input, context}) => {
    const {predicate} = await queryPredicate(context, input);

    return queueLayerTiles(context, predicate, input);
  }),
});
