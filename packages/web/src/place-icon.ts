import type {CatalogTag} from '@places/common/contract/catalog';

export function placeEmoji(tags: CatalogTag[] = []) {
  const withIcons = tags
    .filter(tag => tag.icon?.emoji)
    .toSorted((a, b) => a.name.localeCompare(b.name));

  const primaryTag = withIcons.find(tag => tag.name.startsWith('type.')) ?? withIcons[0];
  return primaryTag?.icon?.emoji;
}
