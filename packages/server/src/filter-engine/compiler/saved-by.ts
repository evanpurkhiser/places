import {and, eq, exists} from 'drizzle-orm';
import {QueryBuilder} from 'drizzle-orm/pg-core';

import type {savedBy as savedByDefinition} from '@places/common/filter-engine/filters/saved-by';

import {places, placeSaves, users} from '../../db/schema.ts';
import {match, type PlaceCompilerFor} from '../predicate.ts';

const queryBuilder = new QueryBuilder();

export const savedByCompiler = {
  compile: ({username}) => {
    const matchingSaves = queryBuilder
      .select({placeId: placeSaves.placeId})
      .from(placeSaves)
      .innerJoin(users, eq(users.id, placeSaves.userId))
      .where(and(eq(placeSaves.placeId, places.id), eq(users.username, username.value)));

    return match(exists(matchingSaves));
  },
} satisfies PlaceCompilerFor<typeof savedByDefinition>;
