import {memo} from 'react';

import {useCatalogMutation, type Place} from './catalog.ts';
import {editTag} from './tag-edits.ts';
import {TagList} from './TagList.tsx';
import styles from './Tags.module.css';

export const PlaceTags = memo(function PlaceTags({place}: {place: Place}) {
  const mutation = useCatalogMutation(place.id, editTag);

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
});
