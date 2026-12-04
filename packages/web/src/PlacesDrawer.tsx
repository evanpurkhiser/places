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
    pointerId: number;
    pointerType: string;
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

  function startDrag(event: ReactPointerEvent<HTMLDivElement>) {
    const {currentTarget, target} = event;

    if (!(target instanceof Element) || !currentTarget.contains(target)) {
      return;
    }

    if (!event.isPrimary || event.button !== 0) {
      if (event.pointerType === 'touch') {
        finishDrag();
      }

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

    const height = currentTarget.getBoundingClientRect().height;
    const bottomInset = Number.parseFloat(getComputedStyle(currentTarget).paddingBottom);
    drag.current = {
      pointerId: event.pointerId,
      pointerType: event.pointerType,
      target,
      start: {clientX: event.clientX, clientY: event.clientY},
      startHeight: height,
      height,
      min: Math.min(handleHeight + bottomInset, max),
      max,
      lastY: event.clientY,
      lastTime: event.timeStamp,
      velocity: 0,
      claimed: false,
    };

    if (event.pointerType !== 'touch') {
      target.setPointerCapture(event.pointerId);
    }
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

  function movePointer(event: ReactPointerEvent<HTMLDivElement>) {
    const gesture = drag.current;

    if (gesture?.pointerId !== event.pointerId || event.pointerType === 'touch') {
      return;
    }

    moveDrag(event, event.timeStamp);

    if (!drag.current) {
      gesture.target.releasePointerCapture(event.pointerId);
    } else if (
      didDrag.current &&
      !event.currentTarget.hasPointerCapture(event.pointerId)
    ) {
      event.currentTarget.setPointerCapture(event.pointerId);
    }
  }

  function finishPointer(event: ReactPointerEvent<HTMLDivElement>) {
    if (drag.current?.pointerId !== event.pointerId) {
      return;
    }

    if (
      event.type === 'lostpointercapture' &&
      event.currentTarget.hasPointerCapture(event.pointerId)
    ) {
      return;
    }

    finishDrag(event.type === 'pointerup' ? event.timeStamp : undefined);
  }

  const moveTouch = useEffectEvent((event: TouchEvent) => {
    if (drag.current?.pointerType !== 'touch') {
      return;
    }

    const touch = event.touches[0];

    if (!touch || event.touches.length !== 1 || !event.cancelable) {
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
        onPointerDown={startDrag}
        onPointerMove={movePointer}
        onPointerUp={finishPointer}
        onPointerCancel={finishPointer}
        onLostPointerCapture={finishPointer}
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
