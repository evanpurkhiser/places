/**
 * Explicit provider and tagging settings for tests that load server configuration.
 */
export const testConfig = {
  server: {publicUrl: 'https://maps.example.org/'},
  openai: {key: 'test'},
  instagram: {
    alwaysApplyTags: [],
    excludedTags: [],
    excludedNamespaces: [],
    requiredNamespaces: [],
    capture: {model: 'test'},
  },
};
