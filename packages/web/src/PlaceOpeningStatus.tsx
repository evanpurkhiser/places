import {Popover} from '@base-ui/react/popover';

import {
  openingHours,
  type PlaceHours,
  formatPlaceClock,
  schedulePosition,
  weeklyHours,
} from './opening-status.ts';
import styles from './PlaceOpeningStatus.module.css';

export function PlaceOpeningStatus({
  place,
  now,
  showWeeklyHours = false,
}: {
  place: PlaceHours;
  now: number;
  showWeeklyHours?: boolean;
}) {
  const hours = openingHours(place, now);

  if (!hours) {
    return null;
  }

  const {status, schedule} = hours;
  const summary = (
    <>
      <span className={styles.label}>{status.label}</span>
      {status.detail && ` · ${status.detail}`}
    </>
  );

  if (!showWeeklyHours || !schedule) {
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
            <WeeklyHours schedule={schedule} now={now} timeZone={place.timeZone} />
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

interface WeeklyHoursProps {
  now: number;
  schedule: NonNullable<PlaceHours['hoursWeeklyOpen']>;
  timeZone: PlaceHours['timeZone'];
}

const hourGuides = [4, 8, 12, 16, 20].map(hour => ({
  minute: hour * 60,
  label: String(hour).padStart(2, '0'),
}));

function WeeklyHours({schedule, timeZone, now}: WeeklyHoursProps) {
  const {days, min, max} = weeklyHours(schedule);
  const position = (minute: number) => `${(100 * (minute - min)) / (max - min)}%`;
  const guides = hourGuides.filter(({minute}) => minute > min && minute < max);
  const current = schedulePosition(days, timeZone, now);
  const clock = current && timeZone ? formatPlaceClock(timeZone, now) : null;
  const marker =
    current && current.minute >= min && current.minute < max
      ? position(current.minute)
      : null;

  return (
    <>
      {(guides.length > 0 || clock) && (
        <div className={styles.header}>
          <div className={styles.axis} aria-hidden="true">
            {guides.map(({minute, label}) => (
              <span key={minute} style={{left: position(minute)}}>
                {label}
              </span>
            ))}
          </div>
          {clock && <span className={styles.clock}>{clock}</span>}
        </div>
      )}
      <dl className={styles.week}>
        {days.map(({day, shifts}) => (
          <div
            className={styles.day}
            key={day}
            aria-current={current?.day === day ? true : undefined}
          >
            <dt>{day}</dt>
            <dd className={styles.track} aria-hidden="true">
              {guides.map(({minute}) => (
                <span
                  className={styles.guide}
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
