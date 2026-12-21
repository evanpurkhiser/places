import {z} from 'zod';

import {pinStyle} from '../../contract/pin.ts';
import {unsignedDecimal} from '../values/helpers/decimal.ts';

import {attribute} from './attribute.ts';

const opacity = z
  .string()
  .regex(new RegExp(`^${unsignedDecimal}$`))
  .transform(Number)
  .pipe(pinStyle.shape.opacity.unwrap());

export const pinAttributes = {
  color: attribute(pinStyle.shape.color.unwrap()),
  icon: attribute(pinStyle.shape.icon.unwrap()),
  variant: attribute(pinStyle.shape.variant.unwrap()),
  opacity: attribute(opacity),
};
