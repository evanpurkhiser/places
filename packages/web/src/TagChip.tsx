import {Button} from '@base-ui/react/button';
import {Tooltip} from '@base-ui/react/tooltip';
import {AlignLeft} from 'lucide-react';

import type {Place} from './catalog.ts';
import {Note} from './Note.tsx';
import {useSearch} from './SearchContext.tsx';
import styles from './Tags.module.css';

export function TagChip({
  tag,
  disabled,
}: {
  tag: Place['tags'][number];
  disabled?: boolean;
}) {
  const {addTag} = useSearch();

  const note = tag.note?.trim();
  const button = (
    <Button
      className={styles.tag}
      title={note ? undefined : (tag.description ?? undefined)}
      aria-label={`Filter by ${tag.name}`}
      disabled={disabled}
      onClick={() => addTag(tag.name)}
    >
      {tag.icon?.emoji && <span aria-hidden="true">{tag.icon.emoji}</span>}
      {tag.name}
      {note && <AlignLeft size={8} strokeWidth={2.3} opacity={0.85} aria-hidden="true" />}
    </Button>
  );

  if (!note) {
    return button;
  }

  return (
    <Tooltip.Root>
      <Tooltip.Trigger render={button} />
      <Tooltip.Portal>
        <Tooltip.Positioner className={styles.tagNotePositioner} sideOffset={5}>
          <Tooltip.Popup className={styles.tagNote}>
            <Note>{note}</Note>
          </Tooltip.Popup>
        </Tooltip.Positioner>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}
