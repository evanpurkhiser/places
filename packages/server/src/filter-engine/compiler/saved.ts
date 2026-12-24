import type {saved as savedDefinition} from '@places/common/filter-engine/filters/saved';
import {and, eq, exists} from 'drizzle-orm';
import {QueryBuilder} from 'drizzle-orm/pg-core';

import {places, placeSaves, users} from '../../db/schema.ts';
import type {Context} from '../context.ts';
import {match, type PlaceCompilerFor} from '../predicate.ts';

import {compareDate} from './date.ts';

const queryBuilder = new QueryBuilder();

export const savedCompiler = {
  compile: ({on, by}, {now}: Context) => {
    if (!by) {
      return match(compareDate(places.createdAt, on!, now));
    }

    const condition = and(
      eq(placeSaves.placeId, places.id),
      eq(users.username, by.value),
      on ? compareDate(placeSaves.savedAt, on, now) : undefined,
    );
    const matchingSaves = queryBuilder
      .select({placeId: placeSaves.placeId})
      .from(placeSaves)
      .innerJoin(users, eq(users.id, placeSaves.userId))
      .where(condition);

    return match(exists(matchingSaves));
  },
} satisfies PlaceCompilerFor<typeof savedDefinition>;
