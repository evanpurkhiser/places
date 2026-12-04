import {
  useImperativeHandle,
  useRef,
  type PointerEvent,
  type ReactNode,
  type Ref,
} from 'react';

import {Button} from '@base-ui/react/button';

const snapPoints = ['peek', 'middle', 'full'] as const;
export type DrawerSnapPoint = (typeof snapPoints)[number];

export interface PlacesDrawerHandle {
  getMapFocusY: () => number | undefined;
}

export function PlacesDrawer({
  ref,
  snapPoint,
  onSnapPointChange,
  children,
}: {
  ref: Ref<PlacesDrawerHandle>;
  snapPoint: DrawerSnapPoint;
  onSnapPointChange: (point: DrawerSnapPoint) => void;
  children: ReactNode;
}) {
  const slot = useRef<HTMLDivElement>(null);
  const drawer = useRef<HTMLDivElement>(null);
  const handle = useRef<HTMLButtonElement>(null);
  const drag = useRef<{
    pointerId: number;
    startY: number;
    startHeight: number;
    height: number;
    min: number;
    max: number;
    lastY: number;
    lastTime: number;
    velocity: number;
  } | null>(null);
  const didDrag = useRef(false);

  useImperativeHandle(
    ref,
    () => ({
      getMapFocusY() {
        const gripHeight = handle.current?.offsetHeight;

        if (!gripHeight || !slot.current || !drawer.current || snapPoint === 'full') {
          return;
        }

        const {top, height} = slot.current.getBoundingClientRect();
        const style = getComputedStyle(drawer.current);
        const peekHeight = gripHeight + Number.parseFloat(style.paddingBottom);
        // Use the destination height while the drawer animates to its new snap.
        const snapHeight =
          snapPoint === 'middle'
            ? (height * Number.parseFloat(style.getPropertyValue('--drawer-height'))) /
              100
            : peekHeight;
        const visible = height - Math.max(peekHeight, snapHeight);

        if (visible > 0) {
          return top + visible / 2;
        }
      },
    }),
    [snapPoint],
  );

  function startDrag(event: PointerEvent<HTMLButtonElement>) {
    if (!event.isPrimary || event.button !== 0 || !slot.current || !drawer.current) {
      return;
    }

    const height = drawer.current.getBoundingClientRect().height;
    const bottomInset = Number.parseFloat(getComputedStyle(drawer.current).paddingBottom);
    const max = slot.current.clientHeight;

    drag.current = {
      pointerId: event.pointerId,
      startY: event.clientY,
      startHeight: height,
      height,
      min: Math.min(max, event.currentTarget.offsetHeight + bottomInset),
      max,
      lastY: event.clientY,
      lastTime: event.timeStamp,
      velocity: 0,
    };
    didDrag.current = false;
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function moveDrag(event: PointerEvent<HTMLButtonElement>) {
    const gesture = drag.current;

    if (!gesture || event.pointerId !== gesture.pointerId || !drawer.current) {
      return;
    }

    const distance = gesture.startY - event.clientY;

    if (!didDrag.current && Math.abs(distance) < 5) {
      return;
    }

    didDrag.current = true;
    drawer.current.toggleAttribute('data-dragging', true);
    const elapsed = event.timeStamp - gesture.lastTime;

    if (elapsed > 0) {
      gesture.velocity = (gesture.lastY - event.clientY) / elapsed;
      gesture.lastY = event.clientY;
      gesture.lastTime = event.timeStamp;
    }

    gesture.height = Math.min(
      gesture.max,
      Math.max(gesture.min, gesture.startHeight + distance),
    );
    drawer.current.style.setProperty('--drag-height', `${gesture.height}px`);
  }

  function finishDrag(event: PointerEvent<HTMLButtonElement>) {
    const gesture = drag.current;

    if (!gesture || event.pointerId !== gesture.pointerId) {
      return;
    }

    drag.current = null;

    if (didDrag.current && event.type === 'pointerup') {
      // Project a recent flick forward. A pause before release settles by position alone.
      const velocity = event.timeStamp - gesture.lastTime < 90 ? gesture.velocity : 0;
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

  function step(direction: number) {
    const index = Math.min(2, Math.max(0, snapPoints.indexOf(snapPoint) + direction));
    onSnapPointChange(snapPoints[index]!);
  }

  return (
    <div className="drawer-slot" ref={slot}>
      <div className="places-drawer" ref={drawer} data-snap={snapPoint}>
        <Button
          className="drawer-handle"
          ref={handle}
          aria-label={snapPoint === 'full' ? 'Collapse places' : 'Expand places'}
          aria-controls="places-content"
          aria-expanded={snapPoint !== 'peek'}
          aria-keyshortcuts="ArrowUp ArrowDown Home End"
          onPointerDown={startDrag}
          onPointerMove={moveDrag}
          onPointerUp={finishDrag}
          onPointerCancel={finishDrag}
          onLostPointerCapture={finishDrag}
          onClick={event => {
            if (event.detail === 0 || !didDrag.current) {
              step(snapPoint === 'full' ? -2 : 1);
            }
          }}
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
