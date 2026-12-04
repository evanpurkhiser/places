import {useEffect, useRef, type ComponentProps} from 'react';

import {useLongPress} from 'react-aria/useLongPress';

import type {Place} from './catalog.ts';

type RowPress =
  | {
      kind: 'pending';
      place: Place;
      button: HTMLButtonElement;
      pointerId: number;
      x: number;
      y: number;
    }
  | {kind: 'located'};

const holdMoveTolerance = 8;

export function usePlaceRowActions({
  onSelect,
  onLocate,
}: {
  onSelect: (place: Place) => void;
  onLocate: (place: Place) => void;
}) {
  const press = useRef<RowPress | null>(null);

  useEffect(() => {
    function startPointerPress(event: PointerEvent) {
      if (event.isPrimary && press.current?.kind === 'located') {
        press.current = null;
      }
    }

    function endPointerPress(event: PointerEvent) {
      const current = press.current;

      if (current?.kind === 'pending' && current.pointerId === event.pointerId) {
        press.current = null;
      }
    }

    function suppressReleaseClick(event: MouseEvent) {
      if (event.detail === 0 || press.current?.kind !== 'located') {
        return;
      }

      // Collapsing the drawer can send the release click to the map.
      press.current = null;
      event.preventDefault();
      event.stopPropagation();
    }

    document.addEventListener('pointerdown', startPointerPress, true);
    document.addEventListener('pointerup', endPointerPress, true);
    document.addEventListener('pointercancel', endPointerPress, true);
    document.addEventListener('click', suppressReleaseClick, true);

    return () => {
      document.removeEventListener('pointerdown', startPointerPress, true);
      document.removeEventListener('pointerup', endPointerPress, true);
      document.removeEventListener('pointercancel', endPointerPress, true);
      document.removeEventListener('click', suppressReleaseClick, true);
    };
  }, []);

  function cancelHold() {
    if (press.current?.kind === 'pending') {
      press.current = null;
    }
  }

  const {longPressProps} = useLongPress({
    onLongPress: ({target}) => {
      const current = press.current;

      if (
        current?.kind !== 'pending' ||
        current.button !== target ||
        !target.isConnected
      ) {
        return;
      }

      press.current = {kind: 'located'};
      onLocate(current.place);
    },
  });

  function getRowButtonProps(place: Place) {
    return {
      ...longPressProps,
      'aria-keyshortcuts': 'Shift+Enter',
      onPointerDown: event => {
        if (!event.isPrimary || event.button !== 0 || event.shiftKey) {
          return;
        }

        press.current = {
          kind: 'pending',
          place,
          button: event.currentTarget,
          pointerId: event.pointerId,
          x: event.clientX,
          y: event.clientY,
        };
        longPressProps.onPointerDown?.(event);
      },
      onPointerMove: event => {
        const current = press.current;

        if (
          current?.kind === 'pending' &&
          current.pointerId === event.pointerId &&
          Math.hypot(event.clientX - current.x, event.clientY - current.y) >
            holdMoveTolerance
        ) {
          cancelHold();
        }
      },
      onPointerLeave: event => {
        if (
          press.current?.kind === 'pending' &&
          press.current.pointerId === event.pointerId
        ) {
          cancelHold();
        }

        longPressProps.onPointerLeave?.(event);
      },
      onKeyDown: event => {
        if (!event.shiftKey || event.key !== 'Enter') {
          return;
        }

        event.preventDefault();

        if (!event.repeat) {
          onLocate(place);
        }
      },
      onClick: event => {
        longPressProps.onClick?.(event);

        if (event.shiftKey) {
          onLocate(place);
        } else {
          onSelect(place);
        }
      },
    } satisfies ComponentProps<'button'>;
  }

  return {cancelHold, getRowButtonProps};
}
