import type {CatalogTag} from '@places/common/contract/catalog';

import type {Place} from './catalog.ts';

export interface TagEdit {
  placeId: string;
  tag: CatalogTag;
  assigned: boolean;
}

export function applyTagEdits(tags: Place['tags'], edits: TagEdit[]) {
  return edits.reduce((current, {tag, assigned}) => {
    if (!assigned) {
      return current.filter(item => item.id !== tag.id);
    }

    return current.some(item => item.id === tag.id)
      ? current
      : [...current, {...tag, note: null}];
  }, tags);
}
