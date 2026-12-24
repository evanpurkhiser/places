import {defineFilter} from '../definitions.ts';
import {equality} from '../operators.ts';
import {saveDate} from '../values/save-date.ts';
import {textLiteral} from '../values/text-literal.ts';

export const saved = defineFilter({
  name: 'saved',
  supportsPresence: false,
  description:
    'Match the earliest save or a specific user’s save. Comparisons include or exclude the entire UTC calendar period.',
  examples: [
    {query: 'saved[>2024]', description: 'First saved on or after January 1, 2025.'},
    {query: 'saved[2026-02]', description: 'First saved in February 2026.'},
    {
      query: 'saved[2026-02-01, by:evan]',
      description:
        'Evan saved the place on February 1, even if someone else saved it earlier.',
    },
    {
      query: 'saved[>=2025-06, by:evan] saved[<2025-09, by:evan]',
      description: 'Evan saved the place from June through August 2025.',
    },
    {
      query: 'saved[>=-7d, by:vivian]',
      description: 'Saved by Vivian in the last seven days.',
    },
  ],
  parameters: {
    date: {
      description: 'UTC year, month, or day. Use <, <=, >, or >= for relative cutoffs.',
      type: saveDate,
      operators: ['=', '<', '<=', '>', '>='],
    },
    by: {
      description: 'Exact Places username.',
      type: textLiteral,
      operators: equality,
      optional: true,
    },
  },
  validate: args => {
    const date = args.find(arg => arg.name === 'date');

    if (
      date?.value.type === 'string' &&
      date.value.value.startsWith('-') &&
      (date.operator === null || date.operator === '=')
    ) {
      return 'Relative save dates require <, <=, >, or >=. Try saved[>=-7d].';
    }
  },
});
