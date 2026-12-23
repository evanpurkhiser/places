import type {ReactNode} from 'react';

import {Button} from '@base-ui/react/button';
import {useHotkeys} from '@tanstack/react-hotkeys';
import {motion} from 'motion/react';

import styles from './PlacesDrawer.module.css';
import {
  drawerSnapPoints,
  usePlacesDrawerDrag,
  type DrawerSnapPoint,
} from './use-places-drawer-drag.ts';

export type {DrawerSnapPoint} from './use-places-drawer-drag.ts';

export function PlacesDrawer({
  snapPoint,
  onSnapPointChange,
  activeDetails,
  children,
}: {
  snapPoint: DrawerSnapPoint;
  onSnapPointChange: (point: DrawerSnapPoint) => void;
  activeDetails?: {id: string; content: ReactNode; onClose: () => void};
  children: ReactNode;
}) {
  const {slot, drawer, handle, drawerProps, details, detailsX} = usePlacesDrawerDrag(
    snapPoint,
    onSnapPointChange,
    activeDetails,
  );

  function step(direction: number) {
    const index = Math.min(
      drawerSnapPoints.length - 1,
      Math.max(0, drawerSnapPoints.indexOf(snapPoint) + direction),
    );
    onSnapPointChange(drawerSnapPoints[index]!);
  }

  useHotkeys(
    [
      {hotkey: 'ArrowUp', callback: () => step(1)},
      {hotkey: 'ArrowDown', callback: () => step(-1)},
      {hotkey: 'Home', callback: () => onSnapPointChange('peek')},
      {hotkey: 'End', callback: () => onSnapPointChange('full')},
    ],
    {target: handle},
  );

  return (
    <div className={styles.slot} ref={slot}>
      <motion.div
        {...drawerProps}
        className={styles.drawer}
        ref={drawer}
        data-snap={snapPoint}
      >
        <Button
          className={styles.handle}
          ref={handle}
          aria-label={snapPoint === 'full' ? 'Collapse places' : 'Expand places'}
          aria-controls="places-content"
          aria-expanded={snapPoint !== 'peek'}
          aria-keyshortcuts="ArrowUp ArrowDown Home End"
          onClick={() => step(snapPoint === 'full' ? -2 : 1)}
        />
        <div className={styles.panelContent} id="places-content">
          <div className={styles.results} inert={Boolean(activeDetails)}>
            {children}
          </div>
          {activeDetails && (
            <motion.div
              key={activeDetails.id}
              className={styles.details}
              ref={details}
              style={{x: detailsX}}
            >
              {activeDetails.content}
            </motion.div>
          )}
        </div>
      </motion.div>
    </div>
  );
}
