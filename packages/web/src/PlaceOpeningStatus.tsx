import type {formatOpeningStatus} from './opening-status.ts';
import styles from './PlaceOpeningStatus.module.css';

export function PlaceOpeningStatus({
  status,
}: {
  status: ReturnType<typeof formatOpeningStatus>;
}) {
  if (!status) {
    return null;
  }

  return (
    <span className={styles.status} data-status={status.kind}>
      <span className={styles.label}>{status.label}</span>
      {status.detail && ` · ${status.detail}`}
    </span>
  );
}
