import type {ReactNode} from 'react';

import {Button} from '@base-ui/react/button';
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
  children,
}: {
  snapPoint: DrawerSnapPoint;
  onSnapPointChange: (point: DrawerSnapPoint) => void;
  children: ReactNode;
}) {
  const {slot, drawer, handle, drawerProps} = usePlacesDrawerDrag(
    snapPoint,
    onSnapPointChange,
  );

  function step(direction: number) {
    const index = Math.min(
      drawerSnapPoints.length - 1,
      Math.max(0, drawerSnapPoints.indexOf(snapPoint) + direction),
    );
    onSnapPointChange(drawerSnapPoints[index]!);
  }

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
        <div className={styles.panelContent} id="places-content">
          {children}
        </div>
      </motion.div>
    </div>
  );
}
