import {
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  type PointerEvent as ReactPointerEvent,
} from 'react';

import {
  animate,
  useMotionValue,
  useReducedMotion,
  useTransform,
  type HTMLMotionProps,
  type PanInfo,
} from 'motion/react';

export const drawerSnapPoints = ['peek', 'middle', 'full'] as const;
const dragThreshold = 5;
const drawerSpring = {type: 'spring', stiffness: 420, damping: 34, mass: 0.85} as const;

interface DrawerDetails {
  id: string;
  onClose: () => void;
}

export type DrawerSnapPoint = (typeof drawerSnapPoints)[number];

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

export function usePlacesDrawerDrag(
  snapPoint: DrawerSnapPoint,
  onSnapPointChange: (point: DrawerSnapPoint) => void,
  activeDetails?: DrawerDetails,
) {
  const slot = useRef<HTMLDivElement>(null);
  const drawer = useRef<HTMLDivElement>(null);
  const handle = useRef<HTMLButtonElement>(null);
  const details = useRef<HTMLDivElement>(null);
  const detailsX = useMotionValue(0);
  const dismissing = useRef(false);
  const detailsId = activeDetails?.id;
  const height = useMotionValue(0);
  const dragHeight = useTransform(height, value =>
    value ? `${value}px` : 'var(--drawer-height, auto)',
  );
  const reduceMotion = useReducedMotion();
  const drag = useRef<{
    target: Element;
    pointerId: number;
    touch: boolean;
    startX: number;
    startY: number;
    startHeight: number;
    min: number;
    max: number;
    detailsWidth: number;
    startDetailsX: number;
    phase: 'pending' | 'claimed' | 'dragging' | 'swiping-back';
  } | null>(null);
  const didDrag = useRef(false);
  const settlingTo = useRef<DrawerSnapPoint | null>(null);

  const clearAnimatedHeight = useCallback(() => {
    settlingTo.current = null;
    height.jump(0);
    drawer.current?.removeAttribute('data-dragging');
  }, [height]);

  useLayoutEffect(() => {
    const changedDestination =
      settlingTo.current !== null && settlingTo.current !== snapPoint;

    const resizing = drag.current?.phase === 'dragging';

    if (resizing) {
      drag.current = null;
    }

    if (changedDestination || resizing) {
      clearAnimatedHeight();
    }
  }, [snapPoint, clearAnimatedHeight]);

  useLayoutEffect(() => {
    if (drag.current?.phase === 'swiping-back') {
      drag.current = null;
    }

    dismissing.current = false;
    detailsX.jump(0);
  }, [detailsId, detailsX]);

  function startDrag(event: ReactPointerEvent<HTMLDivElement>) {
    const {currentTarget, target} = event;

    if (
      !event.isPrimary ||
      event.button !== 0 ||
      !(target instanceof Element) ||
      !currentTarget.contains(target)
    ) {
      return;
    }

    drag.current = null;
    didDrag.current = false;
    const max = slot.current?.clientHeight;
    const handleHeight = handle.current?.offsetHeight;

    if (
      !max ||
      !handleHeight ||
      dismissing.current ||
      target.closest('select, textarea, input[type="range"], [contenteditable="true"]')
    ) {
      return;
    }

    const bottomInset = Number.parseFloat(getComputedStyle(currentTarget).paddingBottom);
    drag.current = {
      target,
      pointerId: event.pointerId,
      touch: event.pointerType === 'touch',
      startX: event.clientX,
      startY: event.clientY,
      startHeight: currentTarget.getBoundingClientRect().height,
      min: Math.min(handleHeight + bottomInset, max),
      max,
      detailsWidth: details.current?.contains(target) ? details.current.clientWidth : 0,
      startDetailsX: 0,
      phase: 'pending',
    };
  }

  function claimDrag(dx: number, dy: number) {
    const gesture = drag.current;

    if (!gesture || !drawer.current) {
      return false;
    }

    if (gesture.phase !== 'pending') {
      return true;
    }

    if (dy === 0 || Math.abs(dx) > Math.abs(dy)) {
      if (Math.abs(dx) < dragThreshold) {
        return false;
      }

      if (gesture.detailsWidth && (dx < 0 || detailsX.get() < 0)) {
        gesture.phase = 'swiping-back';
        gesture.startDetailsX = detailsX.get();
        detailsX.stop();
        didDrag.current = true;
        return true;
      }

      drag.current = null;
      return false;
    }

    if (canScroll(gesture.target, drawer.current, -dy)) {
      drag.current = null;
      return false;
    }

    gesture.phase = 'claimed';
    return true;
  }

  function moveDrag(event: PointerEvent, {offset}: PanInfo) {
    const gesture = drag.current;
    const element = drawer.current;

    if (
      !gesture ||
      !element ||
      gesture.pointerId !== event.pointerId ||
      !claimDrag(offset.x, offset.y)
    ) {
      return;
    }

    if (gesture.phase === 'swiping-back') {
      detailsX.set(
        Math.min(0, Math.max(-gesture.detailsWidth, gesture.startDetailsX + offset.x)),
      );
      return;
    }

    if (gesture.phase !== 'dragging') {
      if (Math.abs(offset.y) < dragThreshold) {
        return;
      }

      gesture.startHeight = element.getBoundingClientRect().height;
      gesture.phase = 'dragging';
      settlingTo.current = null;
      height.jump(gesture.startHeight);
      didDrag.current = true;
      element.setAttribute('data-dragging', '');
    }

    height.set(
      Math.min(gesture.max, Math.max(gesture.min, gesture.startHeight - offset.y)),
    );
  }

  function finishSwipeBack(width: number, velocity?: number) {
    const threshold = Math.min(width / 3, 120);
    const onClose =
      velocity !== undefined && detailsX.get() <= -threshold
        ? activeDetails?.onClose
        : undefined;
    dismissing.current = Boolean(onClose);
    const destination = onClose ? -width : 0;

    if (reduceMotion) {
      detailsX.jump(destination);

      onClose?.();
      return;
    }

    animate(detailsX, destination, {
      ...drawerSpring,
      velocity: velocity ?? 0,
      onComplete: onClose,
    });
  }

  function finishDrag(velocity?: PanInfo['velocity']) {
    const gesture = drag.current;
    drag.current = null;

    if (gesture?.phase === 'swiping-back') {
      finishSwipeBack(
        gesture.detailsWidth,
        velocity && Math.max(-2500, Math.min(2500, velocity.x)),
      );
      return;
    }

    if (gesture?.phase !== 'dragging') {
      return;
    }

    const heights = [gesture.min, Math.max(gesture.min, gesture.max * 0.6), gesture.max];
    const releaseVelocity = velocity && Math.max(-2500, Math.min(2500, -velocity.y));
    const projected = height.get() + (releaseVelocity ?? 0) * 0.18;
    const closest = heights.reduce(
      (best, point, index) =>
        Math.abs(point - projected) < Math.abs(heights[best]! - projected) ? index : best,
      0,
    );
    const index = velocity === undefined ? drawerSnapPoints.indexOf(snapPoint) : closest;
    const destination = drawerSnapPoints[index]!;
    settlingTo.current = destination;
    onSnapPointChange(destination);

    if (reduceMotion) {
      clearAnimatedHeight();
      return;
    }

    animate(height, heights[index]!, {
      ...drawerSpring,
      velocity: releaseVelocity ?? 0,
      onComplete: clearAnimatedHeight,
    });
  }

  const moveTouch = useEffectEvent((event: TouchEvent) => {
    const gesture = drag.current;

    if (!gesture?.touch) {
      return;
    }

    const touch = event.touches[0];

    if (!touch || event.touches.length !== 1 || !event.cancelable) {
      finishDrag();
      return;
    }

    // Claim drawer gestures before the browser commits to native scrolling.
    if (claimDrag(touch.clientX - gesture.startX, touch.clientY - gesture.startY)) {
      event.preventDefault();
    }
  });

  useEffect(() => {
    const element = drawer.current;
    const onTouchMove = (event: TouchEvent) => moveTouch(event);
    element?.addEventListener('touchmove', onTouchMove, {passive: false});
    return () => element?.removeEventListener('touchmove', onTouchMove);
  }, []);

  const drawerProps = {
    style: {height: dragHeight},
    onPointerDownCapture: startDrag,
    onPan: moveDrag,
    onPanEnd: (event, {velocity}) => {
      if (event.pointerId === drag.current?.pointerId) {
        finishDrag(event.type === 'pointerup' ? velocity : undefined);
      }
    },
    onTouchStart: event => {
      if (event.touches.length > 1 && drag.current?.touch) {
        finishDrag();
      }
    },
    onClickCapture: event => {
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
    },
  } satisfies HTMLMotionProps<'div'>;

  return {slot, drawer, handle, drawerProps, details, detailsX};
}
