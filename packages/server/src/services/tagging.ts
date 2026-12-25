import {namespace} from '@places/common/contract/namespace';
import {tag} from '@places/common/contract/tag';
import {z} from 'zod';

import type {taggingConfig} from '../config/tagging.ts';

type TagOptions = Omit<z.output<typeof taggingConfig>, 'alwaysApplyTags'> & {
  instructions: string;
};

export const captureCatalog = z.object({
  tags: z.array(tag.pick({id: true, name: true, namespaceId: true, description: true})),
  namespaces: z.array(namespace.pick({id: true, name: true, description: true})),
});

export type CaptureCatalog = z.infer<typeof captureCatalog>;

/**
 * Apply the caller's namespace and tag exclusions to the supplied catalog.
 */
export function assignableTags(catalog: CaptureCatalog, options: TagOptions) {
  const excludedIds = new Set(
    catalog.namespaces
      .filter(group => options.excludedNamespaces.includes(group.name))
      .map(group => group.id),
  );

  return catalog.tags.filter(
    item =>
      !options.excludedTags.includes(item.name) &&
      !excludedIds.has(item.namespaceId ?? ''),
  );
}

export function missingRequiredNamespace(
  catalog: CaptureCatalog,
  tags: CaptureCatalog['tags'],
  required: string[],
) {
  return required.find(name => {
    const group = catalog.namespaces.find(item => item.name === name);
    return !group || !tags.some(tag => tag.namespaceId === group.id);
  });
}

export function buildTagPrompt(catalog: CaptureCatalog, options: TagOptions) {
  const allowed = assignableTags(catalog, options);

  /**
   * Format a namespace and its tags with descriptions and stable ordering.
   */
  const group = (
    name: string,
    description: string | null,
    tags: CaptureCatalog['tags'],
  ) =>
    [
      `## ${name}${description ? ` — ${description}` : ''}`,
      ...tags
        .toSorted((a, b) => a.name.localeCompare(b.name))
        .map(
          item => `  - ${item.name}${item.description ? ` — ${item.description}` : ''}`,
        ),
    ].join('\n');
  const groups = catalog.namespaces
    .filter(item => allowed.some(tag => tag.namespaceId === item.id))
    .toSorted((a, b) => a.name.localeCompare(b.name))
    .map(item =>
      group(
        item.name,
        item.description,
        allowed.filter(tag => tag.namespaceId === item.id),
      ),
    );
  const ungrouped = allowed.filter(item => item.namespaceId === null);

  return [
    `Required tag groups: ${options.requiredNamespaces.join(', ') || 'none'}.`,
    `User preferences:\n${options.instructions || 'Use only evidence-supported tags.'}`,
    'Available tag catalog:',
    ...groups,
    ...(ungrouped.length > 0 ? [group('Ungrouped', null, ungrouped)] : []),
  ].join('\n\n');
}
