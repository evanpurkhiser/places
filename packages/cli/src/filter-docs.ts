import type {QueryDescription} from '@places/common/contract/query';
import {formatQueryReference} from '@places/common/filter-docs';

export function formatFilterDocs(documentation: QueryDescription): string {
  return [
    'Filter language',
    '',
    "Use places list --query '<expression>' to filter saved places.",
    formatQueryReference(documentation),
  ].join('\n');
}
