import {parseQuery, parseValue, SearchError} from '../search/parser.ts';
import type {
  Argument,
  Attribute,
  Diagnostic,
  Expression,
  Query,
  SourceSpan,
  Value,
} from '../search/types.ts';

import {
  InvalidValueError,
  type AttributeDefinition,
  type FilterDefinition,
  type FilterEngineDefinition,
  type FilterEngineImplementation,
  type FunctionDefinition,
  type PresenceDefinitions,
  type PresenceRegistry,
  type RuntimeArguments,
  type ValueDefinition,
  type ValueResult,
} from './definitions.ts';
import {
  describeEntry,
  describeSignature,
  type EngineDescription,
} from './documentation.ts';

const preparedQueryToken = Symbol('prepared query');
const resolvedQueryToken = Symbol('resolved query');

type Attributes<D extends FilterEngineDefinition> = {
  [K in keyof D['attributes']]?: D['attributes'][K] extends AttributeDefinition<infer T>
    ? T
    : never;
};

export interface PreparedQuery<
  D extends FilterEngineDefinition = FilterEngineDefinition,
> {
  readonly attributes: ReadonlyMap<Expression, Attributes<D>>;
  readonly [preparedQueryToken]: true;
  readonly phase: 'prepared';
  readonly query: Query;
}

export interface ResolvedQuery {
  readonly [resolvedQueryToken]: true;
  readonly phase: 'resolved';
  readonly query: Query;
}

interface CompiledQuery<Predicate> {
  predicate: Predicate;

  /**
   * Look up an expression by object identity in the original query tree.
   */
  getPredicate(expression: Expression): Predicate;
}

type Tree<T> =
  | {kind: 'all'}
  | {kind: 'filter'; source: Expression; call: T}
  | {kind: 'and' | 'or'; source: Expression; children: Array<Tree<T>>}
  | {kind: 'not' | 'group'; source: Expression; child: Tree<T>};

interface ValueResolver<Context> {
  resolve?(
    value: unknown,
    context: Context,
    operator: Argument['operator'],
  ): unknown | Promise<unknown>;
  resolveReference?(name: string, context: Context): unknown | Promise<unknown>;
}

interface Resolution<Context> {
  context: Context;
  resolvers: ReadonlyMap<string, ValueResolver<Context>>;
}

type ResolveValue = <C>(host: Resolution<C>) => Promise<unknown>;
type ResolveArguments = <C>(host: Resolution<C>) => Promise<RuntimeArguments>;

interface Compiler<Predicate, Context> {
  compile(
    args: RuntimeArguments,
    context: Context,
    presence: PresenceRegistry<Predicate, Context>,
  ): Predicate;
  presence?(context: Context): Predicate;
}

interface PreparedCall {
  filter: FilterDefinition;
  resolve: ResolveArguments;
}

interface ResolvedCall {
  filter: FilterDefinition;
  arguments: RuntimeArguments;
}

function fail(code: Diagnostic['code'], message: string, source: SourceSpan): never {
  throw new SearchError([{code, message, location: source.location}]);
}

function withSource<T>(source: SourceSpan, operation: () => T): T {
  try {
    return operation();
  } catch (error) {
    if (error instanceof SearchError) {
      throw error;
    }

    if (error instanceof InvalidValueError) {
      fail('invalid_value', error.message, source);
    }

    throw error;
  }
}

async function withSourceAsync<T>(source: SourceSpan, operation: () => T | Promise<T>) {
  try {
    return await operation();
  } catch (error) {
    return withSource(source, () => {
      throw error;
    });
  }
}

function registry<T extends {name: string}>(
  kind: string,
  definitions: Readonly<Record<string, T>>,
) {
  const entries = new Map<string, T>();

  for (const definition of Object.values(definitions)) {
    const key = definition.name;

    if (!key || entries.has(key)) {
      throw new Error(`Duplicate or empty ${kind} registration: ${key}`);
    }

    entries.set(key, definition);
  }

  return entries;
}

/**
 * Checks query syntax and static semantics using only the shared catalog.
 */
export class QueryPreparer<Definition extends FilterEngineDefinition> {
  readonly #attributes: NonNullable<FilterEngineDefinition['attributes']>;
  readonly #values: Map<string, ValueDefinition<unknown>>;
  readonly #filters: Map<string, FilterDefinition>;
  readonly #functions: Map<string, FunctionDefinition>;
  readonly #presenceDefinitions: PresenceDefinitions;
  protected readonly prepared = new WeakMap<PreparedQuery, Tree<PreparedCall>>();

  constructor(definition: Definition) {
    this.#attributes = definition.attributes ?? {};
    this.#values = registry('value', definition.values);
    this.#filters = registry('filter', definition.filters);
    this.#functions = registry('function', definition.functions);
    this.#presenceDefinitions = {
      supports: name => this.#filters.get(name)?.supportsPresence ?? false,
    };
    this.#validateRegistrations();
  }

  describe(): EngineDescription {
    return {
      attributes: Object.entries(this.#attributes).map(([name, definition]) => ({
        ...describeEntry(name, definition),
        appliesTo: definition.appliesTo,
        allowedValues: definition.allowedValues?.slice(),
        namedValues: definition.namedValues?.slice(),
      })),
      values: [...this.#values.values()].map(definition => ({
        name: definition.name,
        description: definition.description,
        literals: definition.literals,
        references: definition.references,
      })),
      filters: [...this.#filters.values()].map(definition => ({
        ...describeSignature(definition),
        presence: definition.supportsPresence,
      })),
      functions: [...this.#functions.values()].map(fn => ({
        ...describeSignature(fn),
        returns: fn.returns.name,
      })),
    };
  }

  protected checkValue(value: ValueDefinition<unknown>) {
    if (this.#values.get(value.name) !== value) {
      throw new Error(`Unregistered value: ${value.name}`);
    }
  }

  #validateRegistrations() {
    for (const definition of this.#values.values()) {
      if (definition.literals !== Boolean(definition.decode)) {
        throw new Error(`Literal capability does not match decoder: ${definition.name}`);
      }
    }

    for (const definition of this.#filters.values()) {
      Object.values(definition.parameters).forEach(parameter =>
        this.checkValue(parameter.type),
      );
    }

    for (const fn of this.#functions.values()) {
      Object.values(fn.parameters).forEach(parameter => this.checkValue(parameter.type));
      this.checkValue(fn.returns);
    }
  }

  protected prepareValue(
    source: Argument,
    value: ValueDefinition<unknown>,
  ): ResolveValue {
    const resolveInput = this.#prepareInput(source.value, value);

    return host =>
      withSourceAsync(source.value, async () => {
        const input = await resolveInput(host);
        const resolver = host.resolvers.get(value.name);

        return resolver?.resolve
          ? resolver.resolve(input, host.context, source.operator)
          : input;
      });
  }

  #prepareInput(value: Value, type: ValueDefinition<unknown>): ResolveValue {
    if (value.type === 'function') {
      const definition = this.#functions.get(value.name);

      if (!definition) {
        fail('unknown_function', `Unknown function: ${value.name}`, value);
      }

      if (definition.returns !== type) {
        fail(
          'invalid_value',
          `Function ${value.name} returns ${definition.returns.name}; expected ${type.name}`,
          value,
        );
      }

      const resolve = this.#prepareArguments(value.arguments, definition, value);
      return host =>
        withSourceAsync(value, async () => definition.evaluate(await resolve(host)));
    }

    if (value.type === 'reference') {
      if (!type.references || !value.name) {
        fail(
          'invalid_value',
          `Named references are not supported for ${type.name}`,
          value,
        );
      }

      return ({resolvers, context}) =>
        withSourceAsync(value, () =>
          resolvers.get(type.name)!.resolveReference!(value.name, context),
        );
    }

    if (!type.literals || !type.decode) {
      fail(
        'invalid_value',
        `Expected a function or reference producing ${type.name}`,
        value,
      );
    }

    const decoded = withSource(value, () => type.decode!(value));
    return () => Promise.resolve(decoded);
  }

  #prepareArguments(
    args: readonly Argument[],
    signature: FilterDefinition | FunctionDefinition,
    source: SourceSpan,
  ): ResolveArguments {
    const parameters = Object.entries(signature.parameters);
    const positionalCount = args.filter(argument => argument.name === null).length;

    if (positionalCount > parameters.length) {
      fail(
        'argument_count',
        `Expected at most ${parameters.length} positional arguments; got ${positionalCount}`,
        source,
      );
    }

    let position = 0;
    let namedSeen = false;
    const seen = new Set<string>();
    const plans = args.map(argument => {
      if (argument.name === null && namedSeen) {
        fail(
          'argument_order',
          'Positional arguments must precede named arguments',
          argument,
        );
      }

      namedSeen ||= argument.name !== null;

      const name = argument.name ?? parameters[position++]?.[0];
      const parameter =
        name && Object.hasOwn(signature.parameters, name)
          ? signature.parameters[name]
          : undefined;

      if (!parameter) {
        fail('unknown_argument', `Unknown argument: ${argument.name}`, argument);
      }

      if (seen.has(name)) {
        fail('duplicate_argument', `Duplicate argument: ${name}`, argument);
      }

      seen.add(name);

      if (
        argument.operator !== null &&
        !parameter.operators?.includes(argument.operator)
      ) {
        fail(
          'invalid_operator',
          `Operator ${argument.operator} is not allowed here`,
          argument,
        );
      }

      return {name, argument, resolve: this.prepareValue(argument, parameter.type)};
    });

    for (const [name, parameter] of parameters) {
      if (!parameter.optional && !seen.has(name)) {
        fail('missing_argument', `Missing argument: ${name}`, source);
      }
    }

    const validationArguments = plans.map(({argument, name}) => ({
      ...argument,
      name,
    }));
    const message =
      'supportsPresence' in signature
        ? signature.validate?.(validationArguments, this.#presenceDefinitions)
        : signature.validate?.(validationArguments);

    if (message) {
      fail('invalid_value', message, source);
    }

    return async host => {
      const argumentResolutions = plans.map(async ({name, argument, resolve}) => ({
        name,
        value: await resolve(host),
        operator: argument.operator,
      }));

      const resolvedArguments = await Promise.all(argumentResolutions);
      return Object.fromEntries(
        resolvedArguments.map(({name, ...argument}) => [name, argument]),
      );
    };
  }

  #prepareAttributes(
    attributes: Attribute[],
    expression: Expression,
  ): Attributes<Definition> {
    const decoded: Attributes<Definition> = {};

    for (const attribute of attributes) {
      const {name} = attribute;

      if (!Object.hasOwn(this.#attributes, name)) {
        fail('invalid_value', `Unknown attribute: ${name}`, attribute);
      }

      const definition = this.#attributes[name];

      if (definition.supports?.(expression) === false) {
        fail('invalid_value', `Attribute ${name} is unsupported here`, attribute);
      }

      if (Object.hasOwn(decoded, name)) {
        fail('invalid_value', `Duplicate attribute: ${name}`, attribute);
      }

      const value = withSource(attribute, () => definition.decode(attribute));
      Object.assign(decoded, {[name]: value});
    }

    return decoded;
  }

  #prepareExpression(
    expression: Expression,
    attributes: Map<Expression, Attributes<Definition>>,
  ): Tree<PreparedCall> {
    if (expression.type === 'and' || expression.type === 'or') {
      return {
        kind: expression.type,
        source: expression,
        children: expression.children.map(child =>
          this.#prepareExpression(child, attributes),
        ),
      };
    }

    if (expression.attributes) {
      attributes.set(
        expression,
        this.#prepareAttributes(expression.attributes, expression),
      );
    }

    if (expression.type === 'not' || expression.type === 'group') {
      return {
        kind: expression.type,
        source: expression,
        child: this.#prepareExpression(expression.expression, attributes),
      };
    }

    const filter = this.#filters.get(expression.key);

    if (!filter) {
      fail('unknown_filter', `Unknown filter: ${expression.key}`, expression);
    }

    return {
      kind: 'filter',
      source: expression,
      call: {
        filter,
        resolve: this.#prepareArguments(expression.arguments, filter, expression),
      },
    };
  }

  prepare(input: string): PreparedQuery<Definition> {
    const query = parseQuery(input);
    const attributes = new Map<Expression, Attributes<Definition>>();
    const result: PreparedQuery<Definition> = {
      attributes,
      [preparedQueryToken]: true,
      phase: 'prepared',
      query,
    };
    this.prepared.set(
      result,
      query ? this.#prepareExpression(query, attributes) : {kind: 'all'},
    );
    return result;
  }
}

/**
 * Resolves and compiles prepared queries using the host implementation.
 */
export class FilterEngine<
  Definition extends FilterEngineDefinition,
  Predicate,
  Context,
> extends QueryPreparer<Definition> {
  readonly #implementation: FilterEngineImplementation<Definition, Predicate, Context>;
  readonly #resolvers = new Map<string, ValueResolver<Context>>();
  readonly #compilers = new Map<string, Compiler<Predicate, Context>>();
  readonly #presence: PresenceRegistry<Predicate, Context>;
  readonly #resolved = new WeakMap<
    ResolvedQuery,
    {tree: Tree<ResolvedCall>; context: Context}
  >();

  constructor(
    definition: Definition,
    implementation: FilterEngineImplementation<Definition, Predicate, Context>,
  ) {
    super(definition);
    this.#implementation = implementation;
    const resolvers = implementation.valueResolvers as Record<
      string,
      ValueResolver<Context> | undefined
    >;

    for (const [key, value] of Object.entries(definition.values)) {
      const resolver = resolvers[key];

      if (value.references && !resolver?.resolveReference) {
        throw new Error(`Missing reference resolver: ${value.name}`);
      }

      if (resolver) {
        this.#resolvers.set(value.name, resolver);
      }
    }

    for (const [key, filter] of Object.entries(definition.filters)) {
      const compiler = implementation.filters[key] as Compiler<Predicate, Context>;

      if (!compiler) {
        throw new Error(`Missing filter compiler: ${filter.name}`);
      }

      if (filter.supportsPresence !== Boolean(compiler.presence)) {
        throw new Error(`Presence capability does not match compiler: ${filter.name}`);
      }

      this.#compilers.set(filter.name, compiler);
    }

    this.#presence = {
      get: name => {
        const compiler = this.#compilers.get(name);
        const presence = compiler?.presence;
        return presence ? context => presence.call(compiler, context) : undefined;
      },
    };
  }

  async #resolveTree(
    tree: Tree<PreparedCall>,
    host: Resolution<Context>,
  ): Promise<Tree<ResolvedCall>> {
    switch (tree.kind) {
      case 'all':
        return tree;
      case 'filter':
        return {
          kind: 'filter',
          source: tree.source,
          call: {
            filter: tree.call.filter,
            arguments: await tree.call.resolve(host),
          },
        };
      case 'not':
      case 'group':
        return {
          kind: tree.kind,
          source: tree.source,
          child: await this.#resolveTree(tree.child, host),
        };
      case 'and':
      case 'or':
        return {
          kind: tree.kind,
          source: tree.source,
          children: await Promise.all(
            tree.children.map(child => this.#resolveTree(child, host)),
          ),
        };
    }
  }

  async resolveValue<V extends Definition['values'][keyof Definition['values']]>(
    input: string,
    definition: V,
    context: Context,
  ): Promise<ValueResult<V>> {
    this.checkValue(definition);
    const value = parseValue(input);
    const argument: Argument = {
      type: 'argument',
      name: null,
      operator: null,
      value,
      text: value.text,
      location: value.location,
    };

    const resolve = this.prepareValue(argument, definition);
    return (await resolve({context, resolvers: this.#resolvers})) as ValueResult<V>;
  }

  async resolve(query: PreparedQuery, context: Context): Promise<ResolvedQuery> {
    const tree = this.prepared.get(query);

    if (!tree) {
      throw new Error('Query was not prepared by this filter engine');
    }

    const result: ResolvedQuery = {
      [resolvedQueryToken]: true,
      phase: 'resolved',
      query: query.query,
    };
    this.#resolved.set(result, {
      tree: await this.#resolveTree(tree, {context, resolvers: this.#resolvers}),
      context,
    });
    return result;
  }

  compile(query: ResolvedQuery): CompiledQuery<Predicate> {
    const resolved = this.#resolved.get(query);

    if (!resolved) {
      throw new Error('Query was not resolved by this filter engine');
    }

    const {context, tree} = resolved;
    const predicates = new Map<Expression, Predicate>();

    const compile = (node: Tree<ResolvedCall>): Predicate => {
      const predicate = compileNode(node);

      if (node.kind !== 'all') {
        predicates.set(node.source, predicate);
      }

      return predicate;
    };

    const compileNode = (node: Tree<ResolvedCall>): Predicate => {
      switch (node.kind) {
        case 'all':
          return this.#implementation.boolean.all();
        case 'filter':
          return withSource(node.source, () =>
            this.#compilers
              .get(node.call.filter.name)!
              .compile(node.call.arguments, context, this.#presence),
          );
        case 'group':
          return compile(node.child);
        case 'not':
          return this.#implementation.boolean.not(compile(node.child));
        case 'and':
        case 'or':
          return this.#implementation.boolean[node.kind](node.children.map(compile));
      }
    };

    const predicate = compile(tree);
    return {
      predicate,
      getPredicate: expression => predicates.get(expression)!,
    };
  }

  async execute(query: PreparedQuery, context: Context): Promise<Predicate> {
    return this.compile(await this.resolve(query, context)).predicate;
  }
}

export function implementFilterEngine<
  const Definition extends FilterEngineDefinition,
  Predicate,
  Context,
>(
  definition: Definition,
  implementation: FilterEngineImplementation<Definition, Predicate, Context>,
): FilterEngine<Definition, Predicate, Context> {
  return new FilterEngine(definition, implementation);
}
