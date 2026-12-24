import {createORPCClient} from '@orpc/client';
import {RPCLink} from '@orpc/client/fetch';
import {createTanstackQueryUtils} from '@orpc/tanstack-query';

import type {Client} from '@places/common/contract';

const client: Client = createORPCClient(
  new RPCLink({
    url: '/rpc',
  }),
);

export const rpc = createTanstackQueryUtils(client);
