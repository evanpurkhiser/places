import type {CatalogTag} from '@places/common/contract/catalog';

import type {Place} from './catalog.ts';
import {TagChip} from './TagChip.tsx';
import {TagPicker} from './TagPicker.tsx';
import styles from './Tags.module.css';

interface Props {
  tags: Place['tags'];
  onAdd: (tag: CatalogTag) => void;
  onRemove: (tag: CatalogTag) => void;
  disabled?: boolean;
}

export function TagList({tags, onAdd, onRemove: removeTag, disabled}: Props) {
  function onRemove(tag: CatalogTag) {
    const note = tags.find(item => item.id === tag.id)?.note?.trim();

    if (note && !window.confirm(`Remove “${tag.name}” and delete its note?\n\n${note}`)) {
      return;
    }

    removeTag(tag);
  }

  return (
    <span className={styles.tags}>
      {tags
        .toSorted((a, b) => a.name.localeCompare(b.name))
        .map(tag => (
          <TagChip
            key={tag.id}
            tag={tag}
            onRemove={() => onRemove(tag)}
            removing={disabled}
          />
        ))}
      <TagPicker
        excludedIds={tags.map(tag => tag.id)}
        onSelect={onAdd}
        disabled={disabled}
      />
    </span>
  );
}
