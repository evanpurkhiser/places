import type {ResolvedArgument} from '@places/common/filter-engine';
import type {saved as savedDefinition} from '@places/common/filter-engine/filters/saved';
import type {SaveDate} from '@places/common/filter-engine/values/save-date';
import {and, eq, exists, gt, gte, lt, lte, sql} from 'drizzle-orm';
import {QueryBuilder} from 'drizzle-orm/pg-core';

import {places, placeSaves, users} from '../../db/schema.ts';
import type {Context} from '../context.ts';
import {match, type PlaceCompilerFor} from '../predicate.ts';

const queryBuilder = new QueryBuilder();

function compareDate(
  column: typeof places.createdAt | typeof placeSaves.savedAt,
  {value: date, operator}: ResolvedArgument<SaveDate>,
  now: number,
) {
  if (date.kind === 'relative') {
    const cutoff = sql`((${new Date(now).toISOString()}::timestamptz at time zone 'UTC' - ${date.interval}::interval) at time zone 'UTC')`;
    const compare = {'>': gt, '>=': gte, '<': lt, '<=': lte, '=': eq};

    return compare[operator ?? '='](column, cutoff);
  }

  switch (operator) {
    case '>':
      return gte(column, date.end);
    case '>=':
      return gte(column, date.start);
    case '<':
      return lt(column, date.start);
    case '<=':
      return lt(column, date.end);
    default:
      return and(gte(column, date.start), lt(column, date.end))!;
  }
}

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
