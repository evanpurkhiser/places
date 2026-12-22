import {MapPin} from 'lucide-react';

import type {Place} from './catalog.ts';
import {placeEmoji} from './place-icon.ts';
import styles from './PlaceIcon.module.css';

export function PlaceIcon({place, size = 18}: {place: Place; size?: number}) {
  const emoji = placeEmoji(place.tags);

  return emoji ? (
    <span className={styles.emoji} style={{fontSize: size}} aria-hidden="true">
      {emoji}
    </span>
  ) : (
    <MapPin size={size} />
  );
}
