import type {Place} from './catalog.ts';

interface OpeningStatus {
  kind: 'open' | 'closed' | 'opens-soon' | 'closes-soon';
  label: string;
  detail?: string;
}

type Schedule = NonNullable<Place['hoursWeeklyOpen']>;

const millisecondsPerSecond = 1000;
const secondsPerMinute = 60;
const minutesPerHour = 60;
const hoursPerDay = 24;
const millisecondsPerMinute = secondsPerMinute * millisecondsPerSecond;
const millisecondsPerHour = minutesPerHour * millisecondsPerMinute;
const millisecondsPerDay = hoursPerDay * millisecondsPerHour;
const soonThreshold = 30 * millisecondsPerMinute;

const weekdays = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
];

const millisecondsPerWeek = weekdays.length * millisecondsPerDay;

function localTime(formatter: Intl.DateTimeFormat, instant: number) {
  const parts = Object.fromEntries(
    formatter.formatToParts(instant).map(part => [part.type, part.value]),
  );

  const weekTime =
    weekdays.indexOf(parts.weekday!) * millisecondsPerDay +
    Number(parts.hour) * millisecondsPerHour +
    Number(parts.minute) * millisecondsPerMinute +
    Number(parts.second) * millisecondsPerSecond +
    Number(parts.fractionalSecond);

  return {
    weekTime,
    date: `${parts.year}-${parts.month}-${parts.day}`,
    weekday: parts.weekday,
    clock: `${parts.hour}:${parts.minute}`,
  };
}

function isOpen(schedule: Schedule, local: number) {
  return schedule.some(
    ([start, end]) =>
      start * millisecondsPerMinute <= local && local < end * millisecondsPerMinute,
  );
}

function nextChange(
  schedule: Schedule,
  formatter: Intl.DateTimeFormat,
  instant: number,
  open: boolean,
) {
  // The split at the week boundary is continuous when both sides are open.
  const wraps =
    schedule[0]![0] === 0 &&
    schedule.at(-1)![1] * millisecondsPerMinute === millisecondsPerWeek;
  const boundaries = schedule
    .map(([start, end]) =>
      open ? end * millisecondsPerMinute : start * millisecondsPerMinute,
    )
    .filter(boundary => !wraps || (boundary !== 0 && boundary !== millisecondsPerWeek));

  let cursor = instant;

  for (;;) {
    const local = localTime(formatter, cursor).weekTime;
    const distance = Math.min(
      ...boundaries.map(boundary => {
        const elapsed = (boundary - local + millisecondsPerWeek) % millisecondsPerWeek;
        return elapsed || millisecondsPerWeek;
      }),
    );
    const target = cursor + distance;

    const sameOffset = (at: number) =>
      localTime(formatter, at).weekTime === (local + at - cursor) % millisecondsPerWeek;

    if (sameOffset(target)) {
      return target;
    }

    // An offset change can skip or repeat scheduled hours. Find the clock jump
    // first and check the state before looking for another scheduled boundary.
    let before = cursor;
    let after = target;

    while (after - before > 1) {
      const middle = Math.floor((before + after) / 2);

      if (sameOffset(middle)) {
        before = middle;
      } else {
        after = middle;
      }
    }

    if (isOpen(schedule, localTime(formatter, after).weekTime) !== open) {
      return after;
    }

    cursor = after;
  }
}

function localWeekFormatter(timeZone: string) {
  try {
    return new Intl.DateTimeFormat('en-GB', {
      timeZone,
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      weekday: 'long',
      hourCycle: 'h23',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      fractionalSecondDigits: 3,
    });
  } catch (error) {
    if (error instanceof RangeError) {
      return null;
    }

    throw error;
  }
}

export type PlaceHours = Pick<Place, 'businessStatus' | 'timeZone' | 'hoursWeeklyOpen'>;

export function openingHours(
  {businessStatus, timeZone, hoursWeeklyOpen}: PlaceHours,
  now: number,
): {status: OpeningStatus; schedule: Schedule | null} | null {
  if (
    businessStatus === 'CLOSED_TEMPORARILY' ||
    businessStatus === 'CLOSED_PERMANENTLY' ||
    hoursWeeklyOpen?.length === 0
  ) {
    return {status: {kind: 'closed', label: 'Closed'}, schedule: null};
  }

  if (!hoursWeeklyOpen) {
    return null;
  }

  const status = formatOpeningStatus(hoursWeeklyOpen, timeZone, now);
  return status && {status, schedule: hoursWeeklyOpen};
}

function formatOpeningStatus(
  hoursWeeklyOpen: Schedule,
  timeZone: Place['timeZone'],
  now: number,
): OpeningStatus | null {
  if (
    hoursWeeklyOpen.length === 1 &&
    hoursWeeklyOpen[0]![0] === 0 &&
    hoursWeeklyOpen[0]![1] * millisecondsPerMinute === millisecondsPerWeek
  ) {
    return {kind: 'open', label: 'Open'};
  }

  if (!timeZone || !Number.isFinite(now)) {
    return null;
  }

  const formatter = localWeekFormatter(timeZone);

  if (!formatter) {
    return null;
  }

  const local = localTime(formatter, now);
  const open = isOpen(hoursWeeklyOpen, local.weekTime);
  const next = nextChange(hoursWeeklyOpen, formatter, now, open);
  const soon = next - now <= soonThreshold;
  const nextLocal = localTime(formatter, next);
  const weekday = local.date === nextLocal.date ? '' : `${nextLocal.weekday} `;
  const at = `${weekday}at ${nextLocal.clock}`;

  if (open) {
    return soon
      ? {kind: 'closes-soon', label: 'Closes soon', detail: at}
      : {kind: 'open', label: 'Open', detail: `closes ${at}`};
  }

  return soon
    ? {kind: 'opens-soon', label: 'Opens soon', detail: at}
    : {kind: 'closed', label: 'Closed', detail: `opens ${at}`};
}
