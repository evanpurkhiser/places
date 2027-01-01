import {expect, it} from 'vitest';

import {QueryPreparer} from '../index.ts';
import {placeFilterEngineDefinition} from '../places.ts';

import {open} from './open.ts';

const engine = new QueryPreparer(placeFilterEngineDefinition);

it('rejects competing interval endpoints', () => {
  expect(() => engine.prepare('open[@now, for:2h, until:@now]')).toThrow(
    'either for or until',
  );
});

it('requires exactly one start selector', () => {
  expect(() => engine.prepare('open[]')).toThrow('exactly one of time or in');
  expect(() => engine.prepare('open[@now, in:30m]')).toThrow('exactly one of time or in');
});

it('accepts every documented argument shape', () => {
  for (const example of open.examples) {
    expect(() => engine.prepare(example.query)).not.toThrow();
  }
});
