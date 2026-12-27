import {openingHours, type PlaceHours} from './opening-status.ts';
import styles from './PlaceOpeningStatus.module.css';

export function PlaceOpeningStatus({place, now}: {place: PlaceHours; now: number}) {
  const hours = openingHours(place, now);

  if (!hours) {
    return null;
  }

  const {status} = hours;

  return (
    <span className={styles.status} data-status={status.kind}>
      <span className={styles.label}>{status.label}</span>
      {status.detail && ` · ${status.detail}`}
    </span>
  );
}
