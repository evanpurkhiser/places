import type {SQL} from 'drizzle-orm';

import type {FilterCompilerFor, FilterDefinition} from '@places/common/filter-engine';

import type {Context} from './context.ts';

interface StandardPredicate {
  type: 'standard';
  sql: SQL;
}

interface GeographicPredicate {
  type: 'geographic';
  sql: SQL;
  geometry: SQL;
}

export type PlacePredicate = StandardPredicate | GeographicPredicate;

export function match(sql: SQL): StandardPredicate {
  return {type: 'standard', sql};
}

export function geoMatch(sql: SQL, geometry: SQL): GeographicPredicate {
  return {type: 'geographic', sql, geometry};
}

export type PlaceCompilerFor<D extends FilterDefinition> = FilterCompilerFor<
  D,
  PlacePredicate,
  Context
>;
