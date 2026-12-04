import {Button} from '@base-ui/react/button';
import {mergeProps} from 'react-aria/mergeProps';
import {useLongPress} from 'react-aria/useLongPress';
import {usePress} from 'react-aria/usePress';

import type {Place} from './catalog.ts';

function suppressReleaseClick() {
  const release = new AbortController();
  const options = {capture: true, signal: release.signal};

  // Collapsing the drawer can send the release click to the map.
  document.addEventListener(
    'click',
    event => {
      if (event.detail > 0) {
        release.abort();
        event.preventDefault();
        event.stopPropagation();
      }
    },
    options,
  );
  document.addEventListener('pointerdown', () => release.abort(), options);
}

export function PlaceRowButton({
  place,
  onSelect,
  onLocate,
}: {
  place: Place;
  onSelect: (place: Place) => void;
  onLocate: (place: Place) => void;
}) {
  const {pressProps} = usePress({
    onPress: ({shiftKey}) => (shiftKey ? onLocate : onSelect)(place),
  });
  const {longPressProps} = useLongPress({
    onLongPress: ({target}) => {
      if (!target.isConnected) {
        return;
      }

      suppressReleaseClick();
      onLocate(place);
    },
  });

  return (
    <Button
      {...mergeProps(pressProps, longPressProps)}
      className="place-open"
      aria-keyshortcuts="Shift+Enter Shift+Space"
    >
      <strong>{place.name}</strong>
    </Button>
  );
}
