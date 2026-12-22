import {useMutation, useQueryClient} from '@tanstack/react-query';

import {refreshCatalogSnapshot, type Place} from './catalog.ts';
import {rpc} from './rpc.ts';
import {TagList} from './TagList.tsx';
import styles from './Tags.module.css';

export function PlaceTags({place}: {place: Place}) {
  const queryClient = useQueryClient();
  const onSuccess = () => refreshCatalogSnapshot(queryClient);
  const addMutation = useMutation(rpc.places.tag.mutationOptions({onSuccess}));
  const removeMutation = useMutation(rpc.places.untag.mutationOptions({onSuccess}));

  return (
    <>
      <TagList
        tags={place.tags}
        onAdd={tag => {
          removeMutation.reset();
          addMutation.mutate({placeId: place.id, tag: tag.name});
        }}
        onRemove={tag => {
          addMutation.reset();
          removeMutation.mutate({placeId: place.id, tag: tag.id});
        }}
        disabled={addMutation.isPending || removeMutation.isPending}
      />
      {(addMutation.isError || removeMutation.isError) && (
        <span className={styles.tagSaveError} role="alert">
          Could not update tags. Try again.
        </span>
      )}
    </>
  );
}
