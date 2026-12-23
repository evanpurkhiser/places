import type {CatalogMutation} from './catalog-mutation.ts';
import {rpc} from './rpc.ts';

interface TagEdit {
  placeId: string;
  tagId: string;
  assigned: boolean;
}

export const editTag: CatalogMutation<'placeTags', TagEdit> = {
  table: 'placeTags',
  onMutate(placeTags, {placeId, tagId, assigned}) {
    const row = {placeId, tagId, note: null};

    if (assigned) {
      placeTags.insert(row);
    } else {
      placeTags.delete(placeTags.getKeyFromItem(row));
    }
  },
  mutationFn({placeId, tagId, assigned}) {
    const input = {placeId, tag: tagId};
    return assigned ? rpc.places.tag.call(input) : rpc.places.untag.call(input);
  },
};
