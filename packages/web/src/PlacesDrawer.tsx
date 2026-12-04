import {
  useEffect,
  useEffectEvent,
  useRef,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';

import {Button} from '@base-ui/react/button';

const snapPoints = ['peek', 'middle', 'full'] as const;
const dragThreshold = 5;
export type DrawerSnapPoint = (typeof snapPoints)[number];

type Point = Pick<PointerEvent, 'clientX' | 'clientY'>;
interface Contact {
  kind: 'pointer' | 'touch';
  id: number;
}

function dragDirection(start: Point, point: Point) {
  const horizontal = Math.abs(start.clientX - point.clientX);
  const vertical = Math.abs(start.clientY - point.clientY);

  if (vertical > 0 && vertical >= horizontal) {
    return 'vertical';
  }

  return horizontal >= dragThreshold ? 'horizontal' : null;
}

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
    contact: Contact;
    target: Element;
    start: Point;
    startHeight: number;
    height: number;
    min: number;
    max: number;
    lastY: number;
    lastTime: number;
    velocity: number;
    claimed: boolean;
  } | null>(null);
  const didDrag = useRef(false);

  function startDrag(contact: Contact, point: Point, target: EventTarget, time: number) {
    if (!(target instanceof Element) || !drawer.current?.contains(target)) {
      return;
    }

    finishDrag();
    didDrag.current = false;
    const max = slot.current?.clientHeight;
    const handleHeight = handle.current?.offsetHeight;

    if (
      !max ||
      !handleHeight ||
      target.closest('select, textarea, input[type="range"], [contenteditable="true"]')
    ) {
      return;
    }

    const height = drawer.current.getBoundingClientRect().height;
    const bottomInset = Number.parseFloat(getComputedStyle(drawer.current).paddingBottom);
    drag.current = {
      contact,
      target,
      start: {clientX: point.clientX, clientY: point.clientY},
      startHeight: height,
      height,
      min: Math.min(handleHeight + bottomInset, max),
      max,
      lastY: point.clientY,
      lastTime: time,
      velocity: 0,
      claimed: false,
    };

    return target;
  }

  function moveDrag(point: Point, time: number) {
    const gesture = drag.current;

    if (!gesture || !drawer.current) {
      return false;
    }

    const distance = gesture.start.clientY - point.clientY;

    if (!gesture.claimed) {
      const direction = dragDirection(gesture.start, point);

      if (
        direction === 'horizontal' ||
        (direction && canScroll(gesture.target, drawer.current, distance))
      ) {
        drag.current = null;
        return false;
      }

      if (!direction) {
        return false;
      }

      gesture.claimed = true;
    }

    if (!didDrag.current && Math.abs(distance) < dragThreshold) {
      return true;
    }

    didDrag.current = true;
    drawer.current.toggleAttribute('data-dragging', true);
    const elapsed = time - gesture.lastTime;

    if (elapsed > 0) {
      gesture.velocity = (gesture.lastY - point.clientY) / elapsed;
      gesture.lastY = point.clientY;
      gesture.lastTime = time;
    }

    gesture.height = Math.min(
      gesture.max,
      Math.max(gesture.min, gesture.startHeight + distance),
    );
    drawer.current.style.setProperty('--drag-height', `${gesture.height}px`);
    return true;
  }

  function finishDrag(releaseTime?: number) {
    const gesture = drag.current;

    if (!gesture) {
      return;
    }

    drag.current = null;

    if (didDrag.current && releaseTime !== undefined) {
      // Project a recent flick forward. A pause before release settles by position alone.
      const velocity = releaseTime - gesture.lastTime < 90 ? gesture.velocity : 0;
      const projected = gesture.height + Math.max(-2.5, Math.min(2.5, velocity)) * 180;
      const heights = [
        gesture.min,
        Math.max(gesture.min, gesture.max * 0.6),
        gesture.max,
      ];
      const closest = heights.reduce(
        (best, height, index) =>
          Math.abs(height - projected) < Math.abs(heights[best]! - projected)
            ? index
            : best,
        0,
      );
      onSnapPointChange(snapPoints[closest]!);
    }

    drawer.current?.style.removeProperty('--drag-height');
    drawer.current?.removeAttribute('data-dragging');
  }

  function finishPointer(event: ReactPointerEvent<HTMLDivElement>) {
    const contact = drag.current?.contact;

    if (contact?.kind === 'pointer' && contact.id === event.pointerId) {
      finishDrag(event.type === 'pointerup' ? event.timeStamp : undefined);
    }
  }

  const moveTouch = useEffectEvent((event: TouchEvent) => {
    const contact = drag.current?.contact;
    const touch = event.touches[0];

    if (contact?.kind !== 'touch') {
      return;
    }

    if (
      event.touches.length !== 1 ||
      touch?.identifier !== contact.id ||
      !event.cancelable
    ) {
      finishDrag();
      return;
    }

    if (moveDrag(touch, event.timeStamp)) {
      event.preventDefault();
    }
  });

  useEffect(() => {
    const element = drawer.current;
    const onTouchMove = (event: TouchEvent) => moveTouch(event);

    // Claim an edge swipe before the browser commits it to native scrolling.
    // React's delegated touchmove listener is passive.
    element?.addEventListener('touchmove', onTouchMove, {passive: false});
    return () => element?.removeEventListener('touchmove', onTouchMove);
  }, []);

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
        onPointerDown={event => {
          if (event.isPrimary && event.button === 0 && event.pointerType !== 'touch') {
            const target = startDrag(
              {kind: 'pointer', id: event.pointerId},
              event,
              event.target,
              event.timeStamp,
            );

            target?.setPointerCapture(event.pointerId);
          }
        }}
        onPointerMove={event => {
          const contact = drag.current?.contact;

          if (contact?.kind !== 'pointer' || contact.id !== event.pointerId) {
            return;
          }

          if (event.buttons === 0) {
            finishDrag();
            return;
          }

          moveDrag(event, event.timeStamp);

          if (!drag.current && event.target instanceof Element) {
            event.target.releasePointerCapture(event.pointerId);
          }

          if (
            didDrag.current &&
            !event.currentTarget.hasPointerCapture(event.pointerId)
          ) {
            event.currentTarget.setPointerCapture(event.pointerId);
          }
        }}
        onPointerUp={finishPointer}
        onPointerCancel={finishPointer}
        onLostPointerCapture={event => {
          if (!event.currentTarget.hasPointerCapture(event.pointerId)) {
            finishPointer(event);
          }
        }}
        onTouchStart={event => {
          const touch = event.touches[0];

          if (touch && event.touches.length === 1) {
            startDrag(
              {kind: 'touch', id: touch.identifier},
              touch,
              event.target,
              event.timeStamp,
            );
          } else if (drag.current?.contact.kind === 'touch') {
            finishDrag();
          }
        }}
        onTouchEnd={event => {
          const contact = drag.current?.contact;

          if (
            contact?.kind === 'touch' &&
            Array.from(event.changedTouches).some(
              touch => touch.identifier === contact.id,
            )
          ) {
            finishDrag(event.touches.length === 0 ? event.timeStamp : undefined);
          }
        }}
        onTouchCancel={() => {
          if (drag.current?.contact.kind === 'touch') {
            finishDrag();
          }
        }}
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
