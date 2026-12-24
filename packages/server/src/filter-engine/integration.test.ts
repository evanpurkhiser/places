import {placeFilterEngineDefinition} from '@places/common/filter-engine/places';
import {SearchError} from '@places/common/search';
import {PgDialect} from 'drizzle-orm/pg-core';
import {describe, expect, it, vi} from 'vitest';

import {placeFilterEngine, validatePlaceQuery} from './index.ts';

function createTestContext() {
  return {
    now: Date.now(),
    tagExists: (name: string) => Promise.resolve(name === 'type.cafe'),
    resolvePoint: vi.fn(),
  };
}

async function compile(query: string, now = Date.now()) {
  const predicate = await placeFilterEngine.execute(placeFilterEngine.prepare(query), {
    ...createTestContext(),
    now,
  });

  return new PgDialect().sqlToQuery(predicate.sql);
}

describe('assembled Places filter engine', () => {
  it('implements every shared filter, function, and value definition', () => {
    const description = placeFilterEngine.describe();

    expect(description.filters.map(filter => filter.name)).toEqual(
      Object.values(placeFilterEngineDefinition.filters).map(filter => filter.name),
    );
    expect(description.functions.map(fn => fn.name)).toEqual(
      Object.values(placeFilterEngineDefinition.functions).map(fn => fn.name),
    );
    expect(description.values.map(value => value.name)).toEqual(
      Object.values(placeFilterEngineDefinition.values).map(value => value.name),
    );
  });

  it.each([
    ['unknown[x]', 'unknown_filter'],
    ['text[coffee]', 'unknown_filter'],
    ['coffee', 'syntax'],
    ['constructor[x]', 'unknown_filter'],
    ['tag[]', 'missing_argument'],
    ['tag[a, b, c]', 'argument_count'],
    ['tag[a, name:b]', 'duplicate_argument'],
    ['tag[x, typo:y]', 'unknown_argument'],
    ['tag[x, notes:y, notes:z]', 'duplicate_argument'],
    ['tag[unknown()]', 'unknown_function'],
    ['tag[@home]', 'invalid_value'],
    ['tagged[false]', 'unknown_filter'],
    ['tag[>type.cafe]', 'invalid_operator'],
    ['tag[!=type.cafe]', 'syntax'],
    ['name[!=coffee]', 'syntax'],
    ['tag[""]', 'invalid_value'],
    ['created[>=2026-09-01]', 'unknown_filter'],
    ['saved[]', 'invalid_value'],
    ['saved[2024, on:2025]', 'duplicate_argument'],
    ['saved[2025-02-29]', 'invalid_value'],
    ['saved[2025-13]', 'invalid_value'],
    ['saved[-7d]', 'invalid_value'],
    ['saved[=-7d]', 'invalid_value'],
    ['saved[by:alice, on:-1mo]', 'invalid_value'],
    ['saved[2025-01-01-02]', 'invalid_value'],
    ['saved[>=-7weeks]', 'invalid_value'],
    ['saved[2025, by:>evan]', 'invalid_operator'],
    ['hours[open(now)]', 'unknown_filter'],
  ])('validates the registered surface: %s', (query, code) => {
    try {
      placeFilterEngine.prepare(query);
      expect.fail('Expected invalid query');
    } catch (error) {
      expect(error).toBeInstanceOf(SearchError);
      const searchError = error as SearchError;
      expect(searchError.diagnostics[0]).toMatchObject({code});
    }
  });

  it('compiles a calendar month with an exclusive upper bound', async () => {
    const result = await compile('saved[2024-02, by:alice]');

    expect(result.params).toEqual([
      'alice',
      '2024-02-01T00:00:00.000Z',
      '2024-03-01T00:00:00.000Z',
    ]);
    expect(result.sql).toContain('"place_saves"."saved_at" <');
  });

  it('anchors relative cutoffs to the query clock', async () => {
    const now = '2026-03-31T12:00:00.000Z';
    const result = await compile('saved[>=-3mo] saved[<-7d]', Date.parse(now));

    expect(result.params).toEqual([now, '3 months', now, '7 days']);
  });

  it('composes predicates and dispatches presence compilers', async () => {
    const result = await compile('(tag[type.cafe] OR !has[tag]) AND !has[notes]');

    expect(result.sql).toContain(' or ');
    expect(result.sql).toContain(' and ');
    expect(result.sql).toContain('not (');
    expect(result.sql).toContain('"places"."user_note" is not null');
    const empty = await compile('');
    expect(empty.sql).toBe('true');
  });
});

describe('validatePlaceQuery', () => {
  it('accepts a styled query using the supplied context', async () => {
    const query = 'tag[type.cafe] (open[@now] OR open[in:1h]{color:red})';

    await expect(validatePlaceQuery(query, createTestContext())).resolves.toBeUndefined();
  });

  it.each(['tag[', 'tag[missing]', 'open[6pm, until:2am]', 'open[@now, for:745h]'])(
    'reports invalid queries as search errors: %s',
    async query => {
      await expect(validatePlaceQuery(query, createTestContext())).rejects.toBeInstanceOf(
        SearchError,
      );
    },
  );
});
