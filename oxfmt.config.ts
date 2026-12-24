import {oxfmt} from '@evanpurkhiser/oxc-config/oxfmt';
import {defineConfig} from 'oxfmt';

export default defineConfig({
  ...oxfmt,
  sortImports: {
    ...oxfmt.sortImports,
    customGroups: oxfmt.sortImports.customGroups.map(group =>
      group.groupName === 'project-internal'
        ? {...group, elementNamePattern: [...group.elementNamePattern, '@places/**']}
        : group,
    ),
  },
  ignorePatterns: ['packages/common/src/search/generated.js'],
});
