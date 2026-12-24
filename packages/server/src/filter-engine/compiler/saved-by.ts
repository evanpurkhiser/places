import type {savedBy as savedByDefinition} from '@places/common/filter-engine/filters/saved-by';
import {and, eq, exists, type SQL} from 'drizzle-orm';
import {QueryBuilder} from 'drizzle-orm/pg-core';

import {places, placeSaves, users} from '../../db/schema.ts';
import {match, type PlaceCompilerFor} from '../predicate.ts';

const queryBuilder = new QueryBuilder();

export function savedByUser(username: string, condition?: SQL) {
  const matchingSaves = queryBuilder
    .select({placeId: placeSaves.placeId})
    .from(placeSaves)
    .innerJoin(users, eq(users.id, placeSaves.userId))
    .where(
      and(eq(placeSaves.placeId, places.id), eq(users.username, username), condition),
    );

  return match(exists(matchingSaves));
}

export const savedByCompiler = {
  compile: ({username}) => savedByUser(username.value),
} satisfies PlaceCompilerFor<typeof savedByDefinition>;
