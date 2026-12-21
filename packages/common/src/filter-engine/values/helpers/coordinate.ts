import {InvalidValueError} from '../../definitions.ts';

import {signedDecimal} from './decimal.ts';

const pattern = new RegExp(`^${signedDecimal}$`);

export const decodeCoordinate =
  (name: string, limit: number) => (literal: {value: string}) => {
    const input = literal.value.trim();
    const number = Number(input);

    if (
      !pattern.test(input) ||
      !Number.isFinite(number) ||
      number < -limit ||
      number > limit
    ) {
      throw new InvalidValueError(`Expected ${name} from -${limit} to ${limit}`);
    }

    return number;
  };
