import {defineFilter} from '../definitions.ts';
import {saveDate} from '../values/save-date.ts';
import {textLiteral} from '../values/text-literal.ts';

export const saved = defineFilter({
  name: 'saved',
  supportsPresence: false,
  description:
    'Match the earliest save or a specific user’s save. Comparisons include or exclude the entire UTC calendar period.',
  examples: [
    {query: 'saved[2026-02]', description: 'First saved in February 2026.'},
    {
      query: 'saved[>=2025-06] saved[<2025-09]',
      description: 'First saved from June through August 2025.',
    },
    {
      query: 'saved[>=-7d, by:vivian]',
      description: 'Saved by Vivian in the last seven days.',
    },
  ],
  parameters: {
    date: {
      description: 'Calendar period or relative cutoff.',
      type: saveDate,
      operators: ['=', '<', '<=', '>', '>='],
    },
    by: {
      description: 'Exact Places username.',
      type: textLiteral,
      optional: true,
    },
  },
});
