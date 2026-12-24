import type {saved as savedDefinition} from '@places/common/filter-engine/filters/saved';
import type {SaveDate} from '@places/common/filter-engine/values/save-date';
import type {Operator} from '@places/common/search';
import {and, eq, gt, gte, lt, lte, sql} from 'drizzle-orm';

import {places, placeSaves} from '../../db/schema.ts';
import type {Context} from '../context.ts';
import {match, type PlaceCompilerFor} from '../predicate.ts';

import {savedByUser} from './saved-by.ts';

function compareDate(
  column: typeof places.createdAt | typeof placeSaves.savedAt,
  date: SaveDate,
  operator: Operator | null,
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
  compile: ({date, by}, {now}: Context) => {
    const column = by ? placeSaves.savedAt : places.createdAt;
    const condition = compareDate(column, date.value, date.operator, now);

    return by ? savedByUser(by.value, condition) : match(condition);
  },
} satisfies PlaceCompilerFor<typeof savedDefinition>;
