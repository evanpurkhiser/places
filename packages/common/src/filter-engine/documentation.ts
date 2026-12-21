import type {Operator} from '../search/types.ts';

import type {Parameter, QueryExample, Signature} from './definitions.ts';

/**
 * Serializable metadata for a semantic value exposed by a filter engine.
 */
export interface ValueDescription {
  name: string;
  description: string;
  literals: boolean;
  references: boolean;
}

/**
 * Serializable metadata for one named filter or function parameter.
 */
export interface ParameterDescription {
  name: string;
  description: string;
  type: string;
  optional: boolean;
  operators: Operator[];
}

export interface AttributeDescription extends EntryDescription {
  appliesTo?: string;
  allowedValues?: string[];
  namedValues?: string[];
}

export interface EntryDescription {
  name: string;
  description: string;
  examples: QueryExample[];
}

/**
 * Serializable metadata shared by filter and function signatures.
 */
export interface SignatureDescription extends EntryDescription {
  parameters: ParameterDescription[];
}

/**
 * Serializable filter metadata, including whether the filter can participate
 * in presence queries such as `has[notes]`.
 */
export interface FilterDescription extends SignatureDescription {
  presence: boolean;
}

/**
 * Serializable function metadata, including the semantic value it returns.
 */
export interface FunctionDescription extends SignatureDescription {
  returns: string;
}

/**
 * Complete serializable description of the query surface exposed by a running
 * filter engine. Clients use this data for documentation and search builders.
 */
export interface EngineDescription {
  attributes: AttributeDescription[];
  values: ValueDescription[];
  filters: FilterDescription[];
  functions: FunctionDescription[];
}

function describeParameter(name: string, parameter: Parameter): ParameterDescription {
  return {
    name,
    description: parameter.description,
    type: parameter.type.name,
    optional: parameter.optional ?? false,
    operators: [...(parameter.operators ?? [])],
  };
}

interface Documented {
  description: string;
  examples?: readonly QueryExample[];
}

export function describeEntry(name: string, definition: Documented): EntryDescription {
  const examples = definition.examples ?? [];
  return {
    name,
    description: definition.description,
    examples: examples.map(example => ({...example})),
  };
}

/**
 * Converts a shared filter or function signature into transport-safe metadata.
 * Returned arrays and examples are copies that callers may mutate safely.
 */
export function describeSignature(
  definition: Signature & Documented & {name: string},
): SignatureDescription {
  return {
    ...describeEntry(definition.name, definition),
    parameters: Object.entries(definition.parameters).map(([name, parameter]) =>
      describeParameter(name, parameter),
    ),
  };
}
