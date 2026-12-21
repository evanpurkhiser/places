import {oc} from '@orpc/contract';
import {z} from 'zod';

import {mcpTools} from './mcp.ts';

const parameter = z.object({
  name: z.string().describe('Parameter name used in a query expression.'),
  description: z.string().describe('Purpose and accepted values of the parameter.'),
  type: z.string().describe('Registered value type accepted by the parameter.'),
  optional: z.boolean().describe('Whether the parameter may be omitted.'),
  operators: z
    .array(z.enum(['=', '<', '<=', '>', '>=']))
    .describe('Comparison operators accepted by the parameter.'),
});

const queryExample = z.object({
  query: z.string().describe('Valid example query.'),
  description: z.string().optional().describe('What the example matches.'),
});

const documentedEntry = z.object({
  name: z.string().describe('Name used in a query expression.'),
  description: z.string().describe('Purpose and behavior.'),
  examples: z.array(queryExample).describe('Example query expressions.'),
});

const queryAttributeDescription = documentedEntry.extend({
  appliesTo: z.string().optional().describe('Map element styled by this attribute.'),
  allowedValues: z
    .array(z.string())
    .optional()
    .describe('Complete list of accepted query literals.'),
  namedValues: z
    .array(z.string())
    .optional()
    .describe('Named choices accepted alongside custom values.'),
});

const signature = documentedEntry.extend({
  parameters: z.array(parameter).describe('Accepted parameters in positional order.'),
});

const queryValueDescription = z.object({
  name: z.string().describe('Registered value type name.'),
  description: z.string().describe('Values represented by the type.'),
  literals: z.boolean().describe('Whether literal values are accepted.'),
  references: z.boolean().describe('Whether @name references are accepted.'),
});

const queryFilterDescription = signature.extend({
  presence: z.boolean().describe('Whether has[filter] presence checks are supported.'),
});

const queryFunctionDescription = signature.extend({
  returns: z.string().describe('Registered value type returned by the function.'),
});

export const attributeSyntax =
  'Attach {key:value, ...} directly to a filter or group in the map URL’s q parameter. Children override group defaults. Later matching siblings win per pin attribute. Area attributes apply to location filters and their enclosing groups.';

export const queryDescription = z.object({
  attributes: z.array(queryAttributeDescription).describe(attributeSyntax),
  values: z.array(queryValueDescription).describe('Registered value types.'),
  filters: z.array(queryFilterDescription).describe('Available query filters.'),
  functions: z.array(queryFunctionDescription).describe('Available query functions.'),
});

export type QueryDescription = z.infer<typeof queryDescription>;

export const queryContract = {
  describe: oc.meta(mcpTools.query.describe).output(queryDescription),
};
