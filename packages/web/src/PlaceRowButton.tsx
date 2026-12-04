import {useRef} from 'react';

import {Button} from '@base-ui/react/button';
import {useLongPress} from 'react-aria/useLongPress';

import type {Place} from './catalog.ts';

const holdMoveTolerance = 8;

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
  const start = useRef<{x: number; y: number; top: number} | null>(null);
  const {longPressProps} = useLongPress({
    onLongPress: ({target}) => {
      if (
        !target.isConnected ||
        start.current?.top !== target.getBoundingClientRect().top
      ) {
        return;
      }

      suppressReleaseClick();
      onLocate(place);
    },
  });

  return (
    <Button
      {...longPressProps}
      className="place-open"
      aria-keyshortcuts="Shift+Enter"
      onPointerDown={event => {
        if (event.isPrimary && event.button === 0 && !event.shiftKey) {
          start.current = {
            x: event.clientX,
            y: event.clientY,
            top: event.currentTarget.getBoundingClientRect().top,
          };
          longPressProps.onPointerDown?.(event);
        }
      }}
      onPointerMove={event => {
        const point = start.current;

        if (
          event.isPrimary &&
          point &&
          Math.hypot(event.clientX - point.x, event.clientY - point.y) > holdMoveTolerance
        ) {
          start.current = null;
        }
      }}
      onKeyDown={event => {
        if (event.shiftKey && event.key === 'Enter') {
          event.preventDefault();

          if (!event.repeat) {
            onLocate(place);
          }
        }
      }}
      onClick={event => {
        longPressProps.onClick?.(event);
        (event.shiftKey ? onLocate : onSelect)(place);
      }}
    >
      <strong>{place.name}</strong>
    </Button>
  );
}
