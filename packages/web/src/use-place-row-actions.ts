import {
  useCallback,
  useEffect,
  useRef,
  type ComponentProps,
  type PointerEvent,
} from 'react';

import {matchesKeyboardEvent} from '@tanstack/react-hotkeys';

import type {Place} from './catalog.ts';

const holdDuration = 500;
const holdMoveTolerance = 8;

type RowPress =
  | {kind: 'pending'; pointerId: number; x: number; y: number; timer: number}
  | {kind: 'located'; button: HTMLButtonElement};

export function usePlaceRowActions({
  onSelect,
  onLocate,
}: {
  onSelect: (place: Place) => void;
  onLocate: (place: Place) => void;
}) {
  const press = useRef<RowPress | null>(null);
  const cancelHold = useCallback(() => {
    if (press.current?.kind === 'pending') {
      window.clearTimeout(press.current.timer);
      press.current = null;
    }
  }, []);

  useEffect(() => cancelHold, [cancelHold]);

  function startHold(event: PointerEvent<HTMLButtonElement>, place: Place) {
    if (!event.isPrimary || event.button !== 0) {
      return;
    }

    cancelHold();
    press.current = null;

    if (event.shiftKey) {
      return;
    }

    const {currentTarget: button, pointerId, clientX: x, clientY: y} = event;
    const timer = window.setTimeout(() => {
      if (!button.isConnected) {
        press.current = null;
        return;
      }

      press.current = {kind: 'located', button};
      onLocate(place);
    }, holdDuration);

    press.current = {kind: 'pending', pointerId, x, y, timer};
  }

  function trackHold(event: PointerEvent<HTMLButtonElement>) {
    const current = press.current;

    if (
      current?.kind === 'pending' &&
      current.pointerId === event.pointerId &&
      Math.hypot(event.clientX - current.x, event.clientY - current.y) > holdMoveTolerance
    ) {
      cancelHold();
    }
  }

  function getRowButtonProps(place: Place) {
    return {
      'aria-keyshortcuts': 'Shift+Enter',
      onPointerDown: event => startHold(event, place),
      onPointerMove: trackHold,
      onPointerUp: cancelHold,
      onPointerCancel: cancelHold,
      onPointerLeave: cancelHold,
      onKeyDown: event => {
        if (matchesKeyboardEvent(event.nativeEvent, 'Shift+Enter')) {
          event.preventDefault();

          if (!event.repeat) {
            onLocate(place);
          }
        }
      },
      onClick: event => {
        const current = press.current;

        // Releasing a completed hold can still generate a click.
        if (
          event.detail > 0 &&
          current?.kind === 'located' &&
          current.button === event.currentTarget
        ) {
          press.current = null;
          return;
        }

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
