import {Popover} from '@base-ui/react/popover';

import type {Place} from './catalog.ts';
import {
  type formatOpeningStatus,
  formatPlaceClock,
  schedulePosition,
  weeklyHours,
} from './opening-status.ts';
import styles from './PlaceOpeningStatus.module.css';
import {useCurrentMinute} from './use-open-hours.ts';

export function PlaceOpeningStatus({
  status,
  place,
}: {
  status: ReturnType<typeof formatOpeningStatus>;
  place?: Place;
}) {
  if (!status) {
    return null;
  }

  const summary = (
    <>
      <span className={styles.label}>{status.label}</span>
      {status.detail && ` · ${status.detail}`}
    </>
  );

  if (
    !place?.hoursWeeklyOpen?.length ||
    place.businessStatus === 'CLOSED_TEMPORARILY' ||
    place.businessStatus === 'CLOSED_PERMANENTLY'
  ) {
    return (
      <span className={styles.status} data-status={status.kind}>
        {summary}
      </span>
    );
  }

  return (
    <Popover.Root>
      <Popover.Trigger
        data-status={status.kind}
        className={styles.status}
        openOnHover
        closeDelay={150}
      >
        {summary}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner
          className={styles.positioner}
          side="bottom"
          align="start"
          sideOffset={5}
        >
          <Popover.Popup aria-label="Weekly hours" className={styles.popup}>
            <WeeklyHours schedule={place.hoursWeeklyOpen} timeZone={place.timeZone} />
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

interface WeeklyHoursProps {
  schedule: NonNullable<Place['hoursWeeklyOpen']>;
  timeZone: Place['timeZone'];
}

const hourGuides = [4, 8, 12, 16, 20].map(hour => ({
  minute: hour * 60,
  label: String(hour).padStart(2, '0'),
}));

function WeeklyHours({schedule, timeZone}: WeeklyHoursProps) {
  const {days, min, max} = weeklyHours(schedule);
  const position = (minute: number) => `${(100 * (minute - min)) / (max - min)}%`;
  const guides = hourGuides.filter(({minute}) => minute > min && minute < max);
  const now = useCurrentMinute();
  const current = schedulePosition(days, timeZone, now);
  const clock = current && timeZone ? formatPlaceClock(timeZone, now) : null;
  const marker =
    current && current.minute >= min && current.minute < max
      ? position(current.minute)
      : null;

  return (
    <>
      {clock && <div className={styles.clock}>{clock}</div>}
      <dl className={styles.week}>
        {days.map(({day, shifts}) => (
          <div
            className={styles.day}
            key={day}
            aria-current={current?.day === day ? true : undefined}
          >
            <dt>{day}</dt>
            <dd className={styles.track} aria-hidden="true">
              {guides.map(({minute, label}) => (
                <span
                  className={styles.guide}
                  data-hour={label}
                  key={minute}
                  style={{left: position(minute)}}
                />
              ))}
              {shifts.map(({start, end}) => (
                <span
                  className={styles.shift}
                  key={start}
                  style={{
                    left: position(start),
                    width: `${(100 * (end - start)) / (max - min)}%`,
                  }}
                />
              ))}
              {marker && <span className={styles.now} style={{left: marker}} />}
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
    </>
  );
}
