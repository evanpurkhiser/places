import {useId} from 'react';

import {Tooltip} from '@base-ui/react/tooltip';

import type {Place} from './catalog.ts';
import {type formatOpeningStatus, localWeekday, weeklyHours} from './opening-status.ts';
import styles from './PlaceOpeningStatus.module.css';
import {useCurrentMinute} from './use-open-hours.ts';

export function PlaceOpeningStatus({
  status,
  place,
}: {
  status: ReturnType<typeof formatOpeningStatus>;
  place?: Place;
}) {
  const tooltipId = useId();

  if (!status) {
    return null;
  }

  const summary = (
    <span className={styles.status} data-status={status.kind}>
      <span className={styles.label}>{status.label}</span>
      {status.detail && ` · ${status.detail}`}
    </span>
  );

  if (
    !place?.hoursWeeklyOpen?.length ||
    place.businessStatus === 'CLOSED_TEMPORARILY' ||
    place.businessStatus === 'CLOSED_PERMANENTLY'
  ) {
    return summary;
  }

  return (
    <Tooltip.Root>
      <Tooltip.Trigger aria-describedby={tooltipId} render={summary} tabIndex={0} />
      <Tooltip.Portal>
        <Tooltip.Positioner
          className={styles.positioner}
          side="bottom"
          align="start"
          sideOffset={5}
        >
          <Tooltip.Popup id={tooltipId} role="tooltip" className={styles.popup}>
            <WeeklyHours schedule={place.hoursWeeklyOpen} timeZone={place.timeZone} />
          </Tooltip.Popup>
        </Tooltip.Positioner>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}

function WeeklyHours({
  schedule,
  timeZone,
}: {
  schedule: NonNullable<Place['hoursWeeklyOpen']>;
  timeZone: Place['timeZone'];
}) {
  const {days, min, max} = weeklyHours(schedule);
  const today = localWeekday(timeZone, useCurrentMinute());

  return (
    <dl className={styles.week}>
      {days.map(({day, shifts}) => (
        <div
          className={styles.day}
          key={day}
          aria-current={today === day ? 'date' : undefined}
        >
          <dt>{day}</dt>
          <dd className={styles.track} aria-hidden="true">
            {shifts.map(({start, end}) => (
              <span
                key={start}
                style={{
                  left: `${(100 * (start - min)) / (max - min)}%`,
                  width: `${(100 * (end - start)) / (max - min)}%`,
                }}
              />
            ))}
          </dd>
          <dd className={styles.times}>
            {shifts.length ? (
              shifts.map(({start, label}) => <span key={start}>{label}</span>)
            ) : (
              <span className={styles.closed}>Closed</span>
            )}
          </dd>
        </div>
      ))}
    </dl>
  );
}
