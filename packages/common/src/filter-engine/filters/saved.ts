import {defineFilter} from '../definitions.ts';
import {equality} from '../operators.ts';
import {saveDate} from '../values/save-date.ts';
import {textLiteral} from '../values/text-literal.ts';

export const saved = defineFilter({
  name: 'saved',
  supportsPresence: false,
  description:
    'Filter by saver, save date, or both. The date applies to the named user’s save or, by default, the earliest save.',
  examples: [
    {query: 'saved[by:vivian]', description: 'Places Vivian saved.'},
    {query: 'saved[>2024]', description: 'First saved on or after January 1, 2025.'},
    {query: 'saved[2026-02]', description: 'First saved in February 2026.'},
    {
      query: 'saved[by:evan, on:2026-02-01]',
      description:
        'Evan saved the place on February 1, even if someone else saved it earlier.',
    },
    {
      query: 'saved[>=2025-06, by:evan] saved[<2025-09, by:evan]',
      description: 'Evan saved the place from June through August 2025.',
    },
    {
      query: 'saved[by:vivian, on:>=-7d]',
      description: 'Saved by Vivian in the last seven days.',
    },
  ],
  parameters: {
    on: {
      description: 'UTC year, month, or day. Use <, <=, >, or >= for relative cutoffs.',
      type: saveDate,
      optional: true,
      operators: ['=', '<', '<=', '>', '>='],
    },
    by: {
      description: 'Exact, case-sensitive Places username.',
      type: textLiteral,
      operators: equality,
      optional: true,
    },
  },
  validate: args => {
    if (!args.length) {
      return 'saved requires on or by';
    }

    const date = args.find(arg => arg.name === 'on');

    if (
      date?.value.type === 'string' &&
      date.value.value.startsWith('-') &&
      (date.operator === null || date.operator === '=')
    ) {
      return 'Relative save dates require <, <=, >, or >=. Try saved[>=-7d].';
    }
  },
});
