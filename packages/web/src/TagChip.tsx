import {Button} from '@base-ui/react/button';
import {Tooltip} from '@base-ui/react/tooltip';

import type {Place} from './catalog.ts';
import {Note} from './Note.tsx';
import {useSearch} from './SearchContext.tsx';

export function TagChip({
  tag,
  removing,
  onRemove,
}: {
  tag: Place['tags'][number];
  removing?: boolean;
  onRemove?: () => void;
}) {
  const {addTag} = useSearch();

  const note = tag.note?.trim();
  const button = (
    <Button
      className="place-tag"
      title={note ? undefined : (tag.description ?? undefined)}
      aria-label={`Filter by ${tag.name}`}
      disabled={removing}
      onClick={() => addTag(tag.name)}
    >
      {tag.icon?.emoji && <span aria-hidden="true">{tag.icon.emoji}</span>}
      {tag.name}
    </Button>
  );

  return (
    <span className="place-tag-wrap">
      {note ? (
        <Tooltip.Root>
          <Tooltip.Trigger render={button} />
          <Tooltip.Portal>
            <Tooltip.Positioner className="tag-note-positioner" sideOffset={5}>
              <Tooltip.Popup className="tag-note">
                <Note>{note}</Note>
              </Tooltip.Popup>
            </Tooltip.Positioner>
          </Tooltip.Portal>
        </Tooltip.Root>
      ) : (
        button
      )}
      {onRemove && (
        <Button
          className="tag-remove"
          aria-label={`Remove ${tag.name}`}
          title={`Remove ${tag.name}`}
          disabled={removing}
          onClick={onRemove}
        >
          ×
        </Button>
      )}
    </span>
  );
}
