import {createOptimisticAction} from '@tanstack/react-db';

import type {CatalogCollections} from './catalog.ts';
import {rpc} from './rpc.ts';

export interface TagEdit {
  placeId: string;
  tagId: string;
  assigned: boolean;
}

function saveTag({placeId, tagId, assigned}: TagEdit) {
  const input = {placeId, tag: tagId};
  return assigned ? rpc.places.tag.call(input) : rpc.places.untag.call(input);
}

export async function editTag(
  placeTags: CatalogCollections['placeTags'] | undefined,
  edit: TagEdit,
) {
  if (!placeTags) {
    await saveTag(edit);
    return;
  }

  const apply = createOptimisticAction<TagEdit>({
    onMutate: ({placeId, tagId, assigned}) => {
      const row = {placeId, tagId, note: null};

      if (assigned) {
        placeTags.insert(row);
      } else {
        placeTags.delete(placeTags.getKeyFromItem(row));
      }
    },
    mutationFn: async change => {
      const {txid} = await saveTag(change);

      if (txid !== null) {
        await placeTags.utils.awaitTxId(txid);
      }
    },
  });

  await apply(edit).when('settled');
}
