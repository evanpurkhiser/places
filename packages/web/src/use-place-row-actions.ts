import {useEffect, useRef, type ComponentProps} from 'react';

import {LongPressEventType, useLongPress} from 'use-long-press';

import type {Place} from './catalog.ts';

type RowPress = {kind: 'pending'; button: HTMLButtonElement} | {kind: 'located'};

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
    document.addEventListener('click', suppressReleaseClick, true);

    return () => {
      document.removeEventListener('pointerdown', startPointerPress, true);
      document.removeEventListener('click', suppressReleaseClick, true);
    };
  }, []);

  function cancelHold() {
    if (press.current?.kind === 'pending') {
      press.current = null;
    }
  }

  const bindHold = useLongPress<HTMLButtonElement, Place>(
    (_event, {context: place}) => {
      const current = press.current;

      if (!place || current?.kind !== 'pending' || !current.button.isConnected) {
        return;
      }

      press.current = {kind: 'located'};
      onLocate(place);
    },
    {
      detect: LongPressEventType.Pointer,
      threshold: 500,
      cancelOnMovement: 8,
      filterEvents: event =>
        'isPrimary' in event && event.isPrimary && event.button === 0 && !event.shiftKey,
      onStart: event => {
        press.current = {kind: 'pending', button: event.currentTarget};
      },
      onCancel: cancelHold,
    },
  );

  function getRowButtonProps(place: Place) {
    const holdProps = bindHold(place);

    return {
      ...holdProps,
      'aria-keyshortcuts': 'Shift+Enter',
      onPointerCancel: holdProps.onPointerUp,
      onKeyDown: event => {
        if (event.shiftKey && event.key === 'Enter') {
          event.preventDefault();

          if (!event.repeat) {
            onLocate(place);
          }
        }
      },
      onClick: event => {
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
