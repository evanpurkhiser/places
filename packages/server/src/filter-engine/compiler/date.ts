import {InvalidValueError, type ResolvedArgument} from '@places/common/filter-engine';
import type {DateValue} from '@places/common/filter-engine/values/date';
import {and, gt, gte, lt, lte, sql} from 'drizzle-orm';
import type {AnyPgColumn} from 'drizzle-orm/pg-core';

export function compareDate(
  column: AnyPgColumn<{data: Date; columnType: 'PgTimestamp'}>,
  {value: date, operator}: ResolvedArgument<DateValue>,
  now: number,
) {
  if (date.kind === 'relative') {
    if (operator === null || operator === '=') {
      throw new InvalidValueError('Relative dates require <, <=, >, or >=.');
    }

    const cutoff = sql`((${new Date(now).toISOString()}::timestamptz at time zone 'UTC' - ${date.interval}::interval) at time zone 'UTC')`;
    const compare = {'>': gt, '>=': gte, '<': lt, '<=': lte};

    return compare[operator](column, cutoff);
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
