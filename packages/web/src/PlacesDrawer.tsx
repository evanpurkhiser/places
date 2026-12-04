import {useRef, type ReactNode} from 'react';

import {Button} from '@base-ui/react/button';
import {useGesture} from '@use-gesture/react';

const snapPoints = ['peek', 'middle', 'full'] as const;
const dragThreshold = 5;
export type DrawerSnapPoint = (typeof snapPoints)[number];

function canScroll(target: Element, drawer: HTMLElement, distance: number) {
  for (
    let element: Element | null = target;
    element && element !== drawer;
    element = element.parentElement
  ) {
    const max = element.scrollHeight - element.clientHeight;
    const hasRoom = distance > 0 ? element.scrollTop < max - 1 : element.scrollTop > 0;

    if (
      max > 1 &&
      hasRoom &&
      /^(auto|scroll)$/.test(getComputedStyle(element).overflowY)
    ) {
      return true;
    }
  }

  return false;
}

export function PlacesDrawer({
  snapPoint,
  onSnapPointChange,
  children,
}: {
  snapPoint: DrawerSnapPoint;
  onSnapPointChange: (point: DrawerSnapPoint) => void;
  children: ReactNode;
}) {
  const slot = useRef<HTMLDivElement>(null);
  const drawer = useRef<HTMLDivElement>(null);
  const handle = useRef<HTMLButtonElement>(null);
  const drag = useRef<{
    target: Element;
    touch: boolean;
    startX: number;
    startY: number;
    startHeight: number;
    min: number;
    max: number;
    claimed: boolean;
  } | null>(null);
  const didDrag = useRef(false);

  function startDrag(event: Event) {
    finishDrag();
    didDrag.current = false;
    const target = event.target;
    const max = slot.current?.clientHeight;
    const handleHeight = handle.current?.offsetHeight;

    if (
      !(event instanceof PointerEvent) ||
      !event.isPrimary ||
      !(target instanceof Element) ||
      !drawer.current ||
      !max ||
      !handleHeight ||
      target.closest('select, textarea, input[type="range"], [contenteditable="true"]')
    ) {
      return;
    }

    const bottomInset = Number.parseFloat(getComputedStyle(drawer.current).paddingBottom);
    drag.current = {
      target,
      touch: event.pointerType === 'touch',
      startX: event.clientX,
      startY: event.clientY,
      startHeight: drawer.current.getBoundingClientRect().height,
      min: Math.min(handleHeight + bottomInset, max),
      max,
      claimed: false,
    };
  }

  function claimDrag(dx: number, dy: number) {
    const gesture = drag.current;

    if (!gesture || !drawer.current || gesture.claimed) {
      return gesture?.claimed ?? false;
    }

    if (dy === 0 || Math.abs(dx) > Math.abs(dy)) {
      if (Math.abs(dx) >= dragThreshold) {
        finishDrag();
      }

      return false;
    }

    if (canScroll(gesture.target, drawer.current, -dy)) {
      finishDrag();
      return false;
    }

    gesture.claimed = true;
    return true;
  }

  function finishDrag(swipe?: {distance: number; velocity: number}) {
    const gesture = drag.current;
    drag.current = null;

    if (gesture && didDrag.current && swipe) {
      const height = Math.min(
        gesture.max,
        Math.max(gesture.min, gesture.startHeight - swipe.distance),
      );
      const projected = height - Math.max(-2.5, Math.min(2.5, swipe.velocity)) * 180;
      const heights = [
        gesture.min,
        Math.max(gesture.min, gesture.max * 0.6),
        gesture.max,
      ];
      const closest = heights.reduce(
        (best, point, index) =>
          Math.abs(point - projected) < Math.abs(heights[best]! - projected)
            ? index
            : best,
        0,
      );
      onSnapPointChange(snapPoints[closest]!);
    }

    drawer.current?.style.removeProperty('--drag-height');
    drawer.current?.removeAttribute('data-dragging');
  }

  useGesture(
    {
      onDrag: ({
        first,
        last,
        event,
        movement: [dx, dy],
        direction: [, direction],
        velocity: [, speed],
      }) => {
        if (first) {
          startDrag(event);
          return;
        }

        if (last) {
          finishDrag(
            event.type === 'pointerup'
              ? {distance: dy, velocity: speed * direction}
              : undefined,
          );
          return;
        }

        if (!claimDrag(dx, dy) || (!didDrag.current && Math.abs(dy) < dragThreshold)) {
          return;
        }

        const gesture = drag.current!;
        const height = Math.min(
          gesture.max,
          Math.max(gesture.min, gesture.startHeight - dy),
        );
        didDrag.current = true;
        drawer.current?.setAttribute('data-dragging', '');
        drawer.current?.style.setProperty('--drag-height', `${height}px`);
      },
      onTouchStart: ({event}) => {
        if (event.touches.length > 1) {
          finishDrag();
        }
      },
      onTouchMove: ({event}) => {
        const gesture = drag.current;

        if (!gesture?.touch) {
          return;
        }

        const touch = event.touches[0];

        if (!touch || event.touches.length !== 1 || !event.cancelable) {
          finishDrag();
          return;
        }

        // Claim only outward swipes before the browser commits to native scrolling.
        if (claimDrag(touch.clientX - gesture.startX, touch.clientY - gesture.startY)) {
          event.preventDefault();
        }
      },
    },
    {
      target: drawer,
      eventOptions: {passive: false},
      drag: {pointer: {capture: false, keys: false}},
    },
  );

  function step(direction: number) {
    const index = Math.min(2, Math.max(0, snapPoints.indexOf(snapPoint) + direction));
    onSnapPointChange(snapPoints[index]!);
  }

  return (
    <div className="drawer-slot" ref={slot}>
      <div
        className="places-drawer"
        ref={drawer}
        data-snap={snapPoint}
        onClickCapture={event => {
          if (
            didDrag.current &&
            event.detail > 0 &&
            event.target instanceof Node &&
            event.currentTarget.contains(event.target)
          ) {
            didDrag.current = false;
            event.preventDefault();
            event.stopPropagation();
          }
        }}
      >
        <Button
          className="drawer-handle"
          ref={handle}
          aria-label={snapPoint === 'full' ? 'Collapse places' : 'Expand places'}
          aria-controls="places-content"
          aria-expanded={snapPoint !== 'peek'}
          aria-keyshortcuts="ArrowUp ArrowDown Home End"
          onClick={() => step(snapPoint === 'full' ? -2 : 1)}
          onKeyDown={event => {
            switch (event.key) {
              case 'ArrowUp':
                step(1);
                break;
              case 'ArrowDown':
                step(-1);
                break;
              case 'Home':
                onSnapPointChange('peek');
                break;
              case 'End':
                onSnapPointChange('full');
                break;
              default:
                return;
            }

            event.preventDefault();
          }}
        />
        <div className="panel-content" id="places-content">
          {children}
        </div>
      </div>
    </div>
  );
}
