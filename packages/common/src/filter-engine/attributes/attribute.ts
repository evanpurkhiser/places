import type {z} from 'zod';

import {InvalidValueError, type AttributeDefinition} from '../definitions.ts';

type AttributeDefinitionInput<T> = Omit<AttributeDefinition<T>, 'decode'> & {
  schema: z.ZodType<T>;
};

export function defineAttribute<T>({
  schema,
  ...definition
}: AttributeDefinitionInput<T>): AttributeDefinition<T> {
  return {
    ...definition,
    decode({name, value}) {
      const parsed = schema.safeParse(value.value);

      if (!parsed.success) {
        throw new InvalidValueError(`Invalid ${name}: ${value.value}`);
      }

      return parsed.data;
    },
  };
}
