import type {CatalogTag} from '@places/common/contract/catalog';

/**
 * Number of places carrying each tag, keyed by tag ID.
 */
export type TagUsageCounts = ReadonlyMap<CatalogTag['id'], number>;

/**
 * Accumulated similarity score for each suggested tag, keyed by tag ID.
 */
export type TagSuggestionScores = ReadonlyMap<CatalogTag['id'], number>;

interface TaggedPlace {
  tags: ReadonlyArray<Pick<CatalogTag, 'id'>>;
}

/**
 * Maps each tag ID to the number of supplied places that have it. A missing
 * ID means zero uses within that set of places (the viewport or full catalog).
 */
export function countPlaceTags(places: Iterable<TaggedPlace>): TagUsageCounts {
  const counts = new Map<string, number>();

  for (const place of places) {
    for (const {id} of place.tags) {
      counts.set(id, (counts.get(id) ?? 0) + 1);
    }
  }

  return counts;
}

/**
 * Sorts by descending score, then catalog usage, then alphabetical name.
 * Both maps use tag IDs as keys and treat missing entries as zero.
 *
 * @param scores Viewport counts for search or similarity scores for suggestions.
 * @param totalCounts Number of places with each tag across the full catalog.
 */
export function sortTagsByUsage<T extends Pick<CatalogTag, 'id' | 'name'>>(
  tags: readonly T[],
  scores: TagUsageCounts | TagSuggestionScores,
  totalCounts: TagUsageCounts,
) {
  return tags.toSorted(
    (a, b) =>
      (scores.get(b.id) ?? 0) - (scores.get(a.id) ?? 0) ||
      (totalCounts.get(b.id) ?? 0) - (totalCounts.get(a.id) ?? 0) ||
      a.name.localeCompare(b.name),
  );
}

/**
 * Scores candidate tags by their co-occurrence with the selected tags.
 * Each place contributes the square of its summed matching weights to each
 * unselected tag it carries. This rewards matching several selections at once.
 *
 * @param selected Tags already assigned to the place being edited.
 * @param places Saved places whose tag combinations inform suggestions.
 * @param totalCounts Tag ID to catalog-wide place count. A selected tag with
 *   zero or unknown usage gets the same weight as one used once.
 * @returns Unselected tag ID to accumulated score. Only tags that occur
 *   alongside at least one selected tag have an entry.
 */
export function scoreTagSuggestions(
  selected: TaggedPlace['tags'],
  places: Iterable<TaggedPlace>,
  totalCounts: TagUsageCounts,
): TagSuggestionScores {
  // Rarer selections carry more weight when comparing places.
  const weights = new Map(
    selected.map(({id}) => [id, 1 / Math.sqrt(totalCounts.get(id) || 1)]),
  );
  const scores = new Map<string, number>();

  for (const place of places) {
    const overlap = place.tags.reduce((sum, {id}) => sum + (weights.get(id) ?? 0), 0);

    if (!overlap) {
      continue;
    }

    const contribution = overlap ** 2;

    for (const {id} of place.tags) {
      if (!weights.has(id)) {
        scores.set(id, (scores.get(id) ?? 0) + contribution);
      }
    }
  }

  return scores;
}

/**
 * Pins selected tags first, ordered by catalog usage. Suggestions follow in
 * score order. With no selection, all tags sort by catalog usage.
 *
 * @param totalCounts Tag ID to the number of places carrying it in the full catalog.
 */
export function sortPlaceTags<T extends Pick<CatalogTag, 'id' | 'name'>>(
  tags: readonly T[],
  selected: TaggedPlace['tags'],
  places: Iterable<TaggedPlace>,
  totalCounts: TagUsageCounts,
) {
  if (!selected.length) {
    return sortTagsByUsage(tags, totalCounts, totalCounts);
  }

  const checked = new Set(selected.map(tag => tag.id));
  const scores = scoreTagSuggestions(selected, places, totalCounts);
  const ranked = sortTagsByUsage(tags, scores, totalCounts);

  return [
    ...ranked.filter(tag => checked.has(tag.id)),
    ...ranked.filter(tag => !checked.has(tag.id)),
  ];
}
