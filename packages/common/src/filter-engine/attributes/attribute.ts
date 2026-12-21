import type {z} from 'zod';

import {InvalidValueError, type AttributeDefinition} from '../definitions.ts';

export function attribute<T>(schema: z.ZodType<T>): AttributeDefinition<T> {
  return {
    decode({name, value}) {
      const parsed = schema.safeParse(value.value);

      if (!parsed.success) {
        throw new InvalidValueError(`Invalid ${name}: ${value.value}`);
      }

      return parsed.data;
    },
  };
}
