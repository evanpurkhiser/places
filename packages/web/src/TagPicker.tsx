import {use, useMemo, useState} from 'react';

import {Combobox} from '@base-ui/react/combobox';
import type {CatalogTag} from '@places/common/contract/catalog';
import {Check, Ellipsis, Tag as TagIcon} from 'lucide-react';

import {CatalogContext} from './catalog.ts';
import {sortPlaceTags} from './tag-ranking.ts';
import styles from './Tags.module.css';
import {useCanHover} from './use-can-hover.ts';

interface Props {
  tags?: CatalogTag[];
  selected?: CatalogTag[];
  onRemove?: (tag: CatalogTag) => void;
  inline?: boolean;
  onSelect: (tag: CatalogTag) => void;
  disabled?: boolean;
}

export function TagPicker({
  tags,
  selected = [],
  onRemove,
  inline,
  onSelect,
  disabled,
}: Props) {
  const canHover = useCanHover();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const catalog = open ? use(CatalogContext) : null;
  const items = useMemo(
    () =>
      catalog
        ? sortPlaceTags(
            catalog.tags,
            selected,
            catalog.places.values(),
            catalog.tagCounts,
          )
        : (tags ?? []),
    [catalog, selected, tags],
  );

  const options = (
    <>
      <Combobox.Input
        className={styles.search}
        data-inline={inline || undefined}
        aria-label="Search tags"
        placeholder="Search tags…"
      />
      <Combobox.Empty className={styles.status}>No matching tags.</Combobox.Empty>
      <Combobox.List
        aria-label="Tags"
        className={styles.list}
        data-inline={inline || undefined}
      >
        {(tag: CatalogTag) => (
          <Combobox.Item
            key={tag.id}
            value={tag}
            disabled={disabled}
            className={styles.item}
          >
            <span className={styles.icon} aria-hidden="true">
              {tag.icon?.emoji ?? <TagIcon size={16} />}
            </span>
            <span className={styles.label}>{tag.name}</span>
            {tag.description && (
              <span className={styles.description}>{tag.description}</span>
            )}
            {!inline && (
              <Combobox.ItemIndicator className={styles.check}>
                <Check size={14} />
              </Combobox.ItemIndicator>
            )}
          </Combobox.Item>
        )}
      </Combobox.List>
    </>
  );

  return (
    <Combobox.Root
      modal={!inline && !canHover}
      items={items}
      highlightItemOnHover={canHover}
      multiple={!inline}
      value={inline ? null : selected}
      isItemEqualToValue={(a, b) => a.id === b.id}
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
      onValueChange={next => {
        if (!Array.isArray(next)) {
          if (next) {
            onSelect(next);
          }

          return;
        }

        const removed = selected.find(tag => !next.some(item => item.id === tag.id));
        const added = next.find(tag => !selected.some(item => item.id === tag.id));

        if (removed) {
          onRemove?.(removed);
        } else if (added) {
          onSelect(added);
        }
      }}
    >
      {inline ? (
        options
      ) : (
        <>
          <Combobox.Trigger
            className={`${styles.tag} ${styles.trigger}`}
            aria-label="Edit tags"
            disabled={disabled && !open}
          >
            <Ellipsis size={16} />
          </Combobox.Trigger>
          <Combobox.Portal>
            <Combobox.Positioner
              className={styles.positioner}
              sideOffset={4}
              align="start"
            >
              <Combobox.Popup aria-label="Edit tags" className={styles.popup}>
                {options}
              </Combobox.Popup>
            </Combobox.Positioner>
          </Combobox.Portal>
        </>
      )}
    </Combobox.Root>
  );
}
