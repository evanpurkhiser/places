import {useContext, useState} from 'react';

import {Combobox} from '@base-ui/react/combobox';
import {Plus, Tag as TagIcon} from 'lucide-react';

import type {CatalogTag} from '@places/common/contract/catalog';

import {CatalogTagsContext} from './catalog.ts';
import styles from './Tags.module.css';
import {useCanHover} from './use-can-hover.ts';

interface Props {
  tags?: CatalogTag[];
  excludedIds?: string[];
  inline?: boolean;
  onSelect: (tag: CatalogTag) => void;
  disabled?: boolean;
}

export function TagPicker({tags, excludedIds, inline, onSelect, disabled}: Props) {
  const canHover = useCanHover();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const catalogTags = useContext(CatalogTagsContext);
  const availableTags = tags ?? catalogTags;
  const items = excludedIds
    ? availableTags.filter(tag => !excludedIds.includes(tag.id))
    : availableTags;

  const options = (
    <>
      <Combobox.Input
        className={styles.search}
        data-inline={inline || undefined}
        aria-label="Search tags"
        placeholder="Search tags…"
      />
      <Combobox.Empty className={styles.status}>No matching tags.</Combobox.Empty>
      <Combobox.List className={styles.list} data-inline={inline || undefined}>
        {(tag: CatalogTag) => (
          <Combobox.Item key={tag.id} value={tag} className={styles.item}>
            <span className={styles.icon} aria-hidden="true">
              {tag.icon?.emoji ?? <TagIcon size={16} />}
            </span>
            <span className={styles.label}>{tag.name}</span>
            {tag.description && (
              <span className={styles.description}>{tag.description}</span>
            )}
          </Combobox.Item>
        )}
      </Combobox.List>
    </>
  );

  return (
    <Combobox.Root
      items={items}
      highlightItemOnHover={canHover}
      value={null}
      inline={inline}
      open={inline || open}
      onOpenChange={value => {
        if (!inline) {
          setOpen(value);
          setSearch('');
        }
      }}
      inputValue={search}
      onInputValueChange={setSearch}
      itemToStringLabel={(tag: CatalogTag) => tag.name}
      filter={(tag, query) =>
        `${tag.name} ${tag.description ?? ''}`
          .toLocaleLowerCase()
          .includes(query.toLocaleLowerCase())
      }
      onValueChange={tag => {
        if (!tag) {
          return;
        }

        onSelect(tag);
        setOpen(false);
      }}
    >
      {inline ? (
        options
      ) : (
        <>
          <Combobox.Trigger
            className={`${styles.tag} ${styles.trigger}`}
            aria-label="Add tag"
            disabled={disabled}
          >
            <Plus size={12} />
          </Combobox.Trigger>
          <Combobox.Portal>
            <Combobox.Positioner
              className={styles.positioner}
              sideOffset={4}
              align="start"
            >
              <Combobox.Popup className={styles.popup}>{options}</Combobox.Popup>
            </Combobox.Positioner>
          </Combobox.Portal>
        </>
      )}
    </Combobox.Root>
  );
}
