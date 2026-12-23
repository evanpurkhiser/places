import {memo, useEffect} from 'react';

import {useCatalogMutation, type Place} from './catalog.ts';
import {editTag} from './tag-edits.ts';
import {TagList} from './TagList.tsx';
import styles from './Tags.module.css';

export const PlaceTags = memo(function PlaceTags({place}: {place: Place}) {
  const mutation = useCatalogMutation(place.id, editTag);

  const waitingForSync =
    mutation.data === 'sync-delayed' &&
    place.tags.some(tag => tag.id === mutation.variables.tagId) !==
      mutation.variables.assigned;

  const {data, reset} = mutation;

  useEffect(() => {
    if (data === 'sync-delayed' && !waitingForSync) {
      reset();
    }
  }, [data, reset, waitingForSync]);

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
      {waitingForSync && <span role="status">Saved. Waiting for tag sync…</span>}
      {mutation.isError && (
        <span className={styles.tagSaveError} role="alert">
          Could not update tags. Try again.
        </span>
      )}
    </>
  );
});
