import type {
  Argument,
  Attribute,
  Expression,
  Filter,
  FunctionValue,
  Operator,
  ReferenceValue,
  SourceSpan,
  StringValue,
  UnaryExpression,
  Value,
} from './types.ts';

export const nodes = {
  logical(
    type: 'and' | 'or',
    first: Expression,
    rest: Expression[],
    span: SourceSpan,
  ): Expression {
    return rest.length ? {...span, type, children: [first, ...rest]} : first;
  },
  unary(
    type: UnaryExpression['type'],
    expression: Expression,
    span: SourceSpan,
  ): UnaryExpression {
    return {...span, type, expression};
  },
  filter(key: string, args: Argument[], span: SourceSpan): Filter {
    return {...span, type: 'filter', key, arguments: args};
  },
  attribute(name: string, value: StringValue, span: SourceSpan): Attribute {
    return {...span, name, value};
  },
  annotate(
    base: Filter | UnaryExpression,
    attributes: Attribute[],
    span: SourceSpan,
  ): Expression {
    return {...base, ...span, attributes};
  },
  function(name: string, args: Argument[], span: SourceSpan): FunctionValue {
    return {...span, type: 'function', name, arguments: args};
  },
  argument(
    name: string | null,
    operator: Operator | null,
    value: Value,
    span: SourceSpan,
  ): Argument {
    return {...span, type: 'argument', name, operator, value};
  },
  reference(name: StringValue, span: SourceSpan): ReferenceValue {
    return {...span, type: 'reference', name: name.value};
  },
  string(
    chars: Array<string | {escaped: string}>,
    quoted: boolean,
    span: SourceSpan,
  ): StringValue {
    const decoded = chars.reduce<{value: string; wildcards: number[]}>(
      (result, char) => ({
        value: result.value + (typeof char === 'string' ? char : char.escaped),
        wildcards:
          char === '*' ? [...result.wildcards, result.value.length] : result.wildcards,
      }),
      {value: '', wildcards: []},
    );

    return {...span, type: 'string', ...decoded, quoted};
  },
};
