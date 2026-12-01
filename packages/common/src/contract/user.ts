import {oc} from '@orpc/contract';
import {z} from 'zod';

import {mcpTools} from './mcp.ts';

const listedUser = z.object({
  id: z.uuid().describe('Places user UUID.'),
  username: z.string().describe('Places username.'),
});

const userListOutput = z.object({
  users: z.array(listedUser).describe('Places users ordered by username.'),
});

export const userContract = {
  list: oc.meta(mcpTools.users.list).output(userListOutput),
};
