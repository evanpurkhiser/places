import {useContext} from 'react';

import {useMutation, useQueryClient} from '@tanstack/react-query';

import {
  refreshCatalogSnapshot,
  CatalogCollectionsContext,
  type Place,
} from './catalog.ts';
import {editTag, type TagEdit} from './tag-edits.ts';
import {TagList} from './TagList.tsx';
import styles from './Tags.module.css';

export function PlaceTags({place}: {place: Place}) {
  const queryClient = useQueryClient();
  const collections = useContext(CatalogCollectionsContext);
  const mutation = useMutation({
    scope: {id: `place-tags-${place.id}`},
    mutationFn: (edit: TagEdit) => editTag(collections?.placeTags, edit),
    onSettled: () => refreshCatalogSnapshot(queryClient),
  });

  return (
    <>
      <TagList
        tags={place.tags}
        onAdd={tag => mutation.mutate({placeId: place.id, tagId: tag.id, assigned: true})}
        onRemove={tag =>
          mutation.mutate({placeId: place.id, tagId: tag.id, assigned: false})
        }
        disabled={mutation.isPending}
      />
      {mutation.isError && (
        <span className={styles.tagSaveError} role="alert">
          Could not update tags. Try again.
        </span>
      )}
    </>
  );
}
