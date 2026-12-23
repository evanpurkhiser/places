import {useContext} from 'react';

import {useMutation, useQueryClient} from '@tanstack/react-query';

import {refreshCatalogSnapshot, TagEditsContext, type Place} from './catalog.ts';
import {rpc} from './rpc.ts';
import type {TagEdit} from './tag-edits.ts';
import {TagList} from './TagList.tsx';
import styles from './Tags.module.css';

export function PlaceTags({place}: {place: Place}) {
  const queryClient = useQueryClient();
  const setEdits = useContext(TagEditsContext);
  const mutation = useMutation({
    scope: {id: `place-tags-${place.id}`},
    mutationFn: ({placeId, tag, assigned}: TagEdit): Promise<{tagId: string}> =>
      assigned
        ? rpc.places.tag.call({placeId, tag: tag.name})
        : rpc.places.untag.call({placeId, tag: tag.id}),
    onMutate: edit => setEdits?.(current => [...current, edit]),
    onError: (_, edit) => setEdits?.(current => current.filter(item => item !== edit)),
    onSuccess: () => refreshCatalogSnapshot(queryClient),
  });

  return (
    <>
      <TagList
        tags={place.tags}
        onAdd={tag => mutation.mutate({placeId: place.id, tag, assigned: true})}
        onRemove={tag => mutation.mutate({placeId: place.id, tag, assigned: false})}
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
