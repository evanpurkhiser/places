import type {CatalogTag} from '@places/common/contract/catalog';

import type {Place} from './catalog.ts';
import {TagChip} from './TagChip.tsx';
import {TagPicker} from './TagPicker.tsx';
import styles from './Tags.module.css';

interface Props {
  place: Place;
  onAdd: (tag: CatalogTag) => void;
  onRemove: (tag: CatalogTag) => void;
  disabled?: boolean;
}

export function TagList({place, onAdd, onRemove, disabled}: Props) {
  return (
    <span className={styles.tags}>
      {place.tags
        .toSorted((a, b) => a.name.localeCompare(b.name))
        .map(tag => (
          <TagChip
            key={tag.id}
            tag={tag}
            onRemove={() => onRemove(tag)}
            removing={disabled}
          />
        ))}
      <TagPicker place={place} onRemove={onRemove} onSelect={onAdd} disabled={disabled} />
    </span>
  );
}
