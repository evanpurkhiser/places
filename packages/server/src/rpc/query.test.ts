import {createORPCClient} from '@orpc/client';
import {RPCLink} from '@orpc/client/fetch';
import {RPCHandler} from '@orpc/server/fetch';
import type {Client} from '@places/common/contract';
import {expect, it} from 'vitest';

import {placeFilterEngine} from '../filter-engine/index.ts';

import {queryRouter} from './query.ts';

it('serves serializable documentation for the registered query capabilities', async () => {
  const handler = new RPCHandler({query: queryRouter});
  const client: Client = createORPCClient(
    new RPCLink({
      origin: 'http://localhost',
      url: '/rpc',
      fetch: async (url, init) => {
        const {response} = await handler.handle(new Request(url, init), {
          prefix: '/rpc',
        });
        return response ?? new Response(null, {status: 404});
      },
    }),
  );
  const documentation = await client.query.describe();

  expect(documentation).toEqual(placeFilterEngine.describe());
  expect(documentation.attributes).toMatchObject([
    {name: 'color', appliesTo: 'pin'},
    {name: 'icon', appliesTo: 'pin'},
    {name: 'variant', appliesTo: 'pin'},
    {name: 'opacity', appliesTo: 'pin'},
    {name: 'outline', appliesTo: 'area', namedValues: expect.arrayContaining(['teal'])},
    {name: 'fill', appliesTo: 'area', namedValues: expect.arrayContaining(['teal'])},
    {name: 'overlay', appliesTo: 'area', allowedValues: ['true', 'false']},
  ]);

  for (const {examples} of documentation.attributes) {
    for (const {query} of examples) {
      expect(() => placeFilterEngine.prepare(query)).not.toThrow();
    }
  }

  expect(documentation.filters.map(filter => filter.name)).toEqual([
    'id',
    'tag',
    'source',
    'savedBy',
    'name',
    'address',
    'notes',
    'has',
    'location',
    'open',
  ]);
  expect(documentation.functions.map(fn => fn.name)).toEqual([
    'point',
    'radius',
    'rect',
    'sector',
  ]);

  for (const filter of documentation.filters) {
    expect(filter.description).not.toBe('');
    expect(filter.examples.length).toBeGreaterThan(0);

    for (const example of filter.examples) {
      expect(() => placeFilterEngine.prepare(example.query)).not.toThrow();
    }
  }
});
