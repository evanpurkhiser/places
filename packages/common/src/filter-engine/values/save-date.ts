import {z} from 'zod';

import {defineValue, InvalidValueError} from '../definitions.ts';

export type SaveDate =
  | {kind: 'period'; start: Date; end: Date}
  | {kind: 'relative'; interval: string};

const calendarDate = z.iso.date();

export const saveDate = defineValue<SaveDate>()({
  name: 'save date',
  description:
    'UTC year, month, or day (YYYY, YYYY-MM, YYYY-MM-DD), or a relative cutoff such as -7d, -3mo, or -1y.',
  literals: true,
  references: false,
  decode: ({value}) => {
    const relative = /^-([1-9]\d*)(d|mo|y)$/.exec(value);

    if (relative) {
      const unit =
        relative[2] === 'd' ? 'days' : relative[2] === 'mo' ? 'months' : 'years';
      const amount = Number(relative[1]);

      if (amount > {days: 365000, months: 12000, years: 1000}[unit]) {
        throw new InvalidValueError('Relative save date is too far in the past.');
      }

      return {kind: 'relative', interval: `${amount} ${unit}`};
    }

    const date =
      value.length === 4 ? `${value}-01-01` : value.length === 7 ? `${value}-01` : value;

    if (!calendarDate.safeParse(date).success || date.startsWith('0000')) {
      throw new InvalidValueError(
        'Expected YYYY, YYYY-MM, YYYY-MM-DD, or a relative cutoff such as -7d.',
      );
    }

    const start = new Date(date);
    const end = new Date(start);

    if (value.length === 4) {
      end.setUTCFullYear(start.getUTCFullYear() + 1);
    } else if (value.length === 7) {
      end.setUTCMonth(start.getUTCMonth() + 1);
    } else {
      end.setUTCDate(start.getUTCDate() + 1);
    }

    return {kind: 'period', start, end};
  },
});
