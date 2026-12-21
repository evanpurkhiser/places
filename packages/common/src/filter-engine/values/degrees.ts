import {defineValue, InvalidValueError} from '../definitions.ts';

import {signedDecimal} from './helpers/decimal.ts';

const pattern = new RegExp(`^(${signedDecimal})deg$`);

export const degrees = defineValue<number>()({
  name: 'degrees',
  description: 'An angle with the deg unit, such as 30deg or 90deg.',
  literals: true,
  references: false,
  decode: literal => {
    const match = pattern.exec(literal.value);
    const angle = match ? Number(match[1]) : Number.NaN;

    if (!Number.isFinite(angle)) {
      throw new InvalidValueError('Expected a finite angle with unit deg');
    }

    return angle;
  },
});
