import {z} from 'zod';

import type {Argument} from '../../search/types.ts';
import {defineValue, InvalidValueError} from '../definitions.ts';

export type DateValue =
  | {kind: 'period'; start: Date; end: Date}
  | {kind: 'relative'; interval: string};

const units = new Map([
  ['d', {name: 'days', max: 365000}],
  ['mo', {name: 'months', max: 12000}],
  ['y', {name: 'years', max: 1000}],
]);

const calendarDate = z.iso.date();

export const date = defineValue<DateValue>()({
  name: 'date',
  description:
    'UTC year, month, or day (YYYY, YYYY-MM, YYYY-MM-DD), or a relative cutoff such as -7d, -3mo, or -1y.',
  literals: true,
  references: false,
  decode: ({value}) => {
    const relative = /^-([1-9]\d*)([a-z]+)$/.exec(value);

    if (relative) {
      const unit = units.get(relative[2]!);

      if (!unit) {
        throw new InvalidValueError('Expected d, mo, or y for a relative date.');
      }

      const amount = Number(relative[1]);

      if (amount > unit.max) {
        throw new InvalidValueError('Relative date is too far in the past.');
      }

      return {kind: 'relative', interval: `${amount} ${unit.name}`};
    }

    const [year, month, day, extra] = value.split('-');
    const iso = `${year}-${month ?? '01'}-${day ?? '01'}`;

    if (extra !== undefined || year === '0000' || !calendarDate.safeParse(iso).success) {
      throw new InvalidValueError(
        'Expected YYYY, YYYY-MM, YYYY-MM-DD, or a relative cutoff such as -7d.',
      );
    }

    const start = new Date(iso);
    const end = new Date(start);

    if (month === undefined) {
      end.setUTCFullYear(start.getUTCFullYear() + 1);
    } else if (day === undefined) {
      end.setUTCMonth(start.getUTCMonth() + 1);
    } else {
      end.setUTCDate(start.getUTCDate() + 1);
    }

    return {kind: 'period', start, end};
  },
});

export function validateDateComparison(argument: Argument) {
  const {value, operator} = argument;

  if (
    value.type === 'string' &&
    value.value.startsWith('-') &&
    (operator === null || operator === '=')
  ) {
    return 'Relative dates require <, <=, >, or >=. Try >=-7d.';
  }
}
