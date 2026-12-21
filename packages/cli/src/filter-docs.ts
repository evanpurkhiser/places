import {attributeSyntax, type QueryDescription} from '@places/common/contract/query';
import type {
  QueryExample,
  ParameterDescription,
  SignatureDescription,
} from '@places/common/filter-engine';

function parameterLabel(parameter: ParameterDescription): string {
  return `${parameter.name}:<${parameter.type}>${parameter.optional ? '?' : ''}`;
}

function signature(definition: SignatureDescription, kind: 'filter' | 'function') {
  const parameters = definition.parameters.map(parameterLabel).join(', ');
  return kind === 'filter'
    ? `${definition.name}[${parameters}]`
    : `${definition.name}(${parameters})`;
}

function examples(items: QueryExample[]) {
  return items.flatMap(example => [
    `  Example: ${example.query}`,
    ...(example.description ? [`    ${example.description}`] : []),
  ]);
}

function details(definition: SignatureDescription): string[] {
  const parameters = definition.parameters.flatMap(parameter => [
    `  ${parameter.name}: ${parameter.type}${parameter.optional ? ' (optional)' : ''} — ${parameter.description}`,
    ...(parameter.operators.length
      ? [`    Operators: ${parameter.operators.join(', ')}`]
      : []),
  ]);
  return [`  ${definition.description}`, ...parameters, ...examples(definition.examples)];
}

function section(title: string, lines: string[]): string[] {
  if (!lines.length) {
    return [];
  }

  return ['', title, ...lines];
}

function attributeDocs(attributes: QueryDescription['attributes']) {
  const groups = Map.groupBy(attributes, attribute => attribute.appliesTo);
  const choices = new Intl.ListFormat('en', {type: 'disjunction'});

  return Array.from(groups).flatMap(([target, entries]) => [
    '',
    target
      ? `${target[0].toUpperCase()}${target.slice(1)} attributes`
      : 'General attributes',
    ...entries.flatMap(attribute => [
      '',
      attribute.name,
      `  ${attribute.description}`,
      ...(attribute.allowedValues
        ? [`  Allowed values: ${choices.format(attribute.allowedValues)}`]
        : []),
      ...(attribute.namedValues
        ? [`  Named values: ${choices.format(attribute.namedValues)}`]
        : []),
      ...examples(attribute.examples),
    ]),
  ]);
}

export function formatFilterDocs(documentation: QueryDescription): string {
  return [
    'Filter language',
    '',
    "Use places list --query '<expression>' to filter saved places.",
    'Combine filters with AND, OR, !, and parentheses.',
    'Whitespace between filters means AND. ! binds before AND, then OR.',
    '  (tag[favorite] OR tag["date night"]) !has[notes]',
    '',
    'Use double quotes around values containing whitespace or syntax characters:',
    `  name["Joe's (Downtown)"]`,
    String.raw`Inside quotes, \" escapes a quote, \\ a backslash, and \* a literal star.`,
    'An unescaped * matches zero or more characters, even inside quotes.',
    'Arguments fill parameters in order or by name; ? marks an optional one.',
    ...section('Map attributes', [
      '',
      attributeSyntax,
      ...attributeDocs(documentation.attributes),
    ]),
    ...section(
      'Filters',
      documentation.filters.flatMap(filter => [
        '',
        signature(filter, 'filter'),
        ...details(filter),
        ...(filter.presence ? [`  Presence: has[${filter.name}]`] : []),
      ]),
    ),
    ...section(
      'Functions',
      documentation.functions.flatMap(fn => [
        '',
        `${signature(fn, 'function')} -> ${fn.returns}`,
        ...details(fn),
      ]),
    ),
    ...section(
      'Value types',
      documentation.values.flatMap(type => [
        '',
        type.name,
        `  ${type.description}`,
        `  Accepts: ${[
          ...(type.literals ? ['literals'] : []),
          ...(type.references ? ['@references'] : []),
          ...documentation.functions
            .filter(fn => fn.returns === type.name)
            .map(fn => `${fn.name}()`),
        ].join(', ')}`,
      ]),
    ),
  ].join('\n');
}
