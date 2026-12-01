import type {Place} from './catalog.ts';

interface OpeningStatus {
  kind: 'open' | 'closed' | 'opens-soon' | 'closes-soon';
  label: string;
  detail?: string;
}

type Schedule = NonNullable<Place['hoursWeeklyOpen']>;

const minute = 60_000;
const day = 24 * 60 * minute;
const week = 7 * day;
const weekdays = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
];

function localWeekTime(formatter: Intl.DateTimeFormat, instant: number) {
  const parts = Object.fromEntries(
    formatter.formatToParts(instant).map(part => [part.type, part.value]),
  );

  return (
    weekdays.indexOf(parts.weekday!) * day +
    Number(parts.hour) * 60 * minute +
    Number(parts.minute) * minute +
    Number(parts.second) * 1000 +
    Number(parts.fractionalSecond)
  );
}

function isOpen(schedule: Schedule, local: number) {
  return schedule.some(([start, end]) => start * minute <= local && local < end * minute);
}

function nextChange(
  schedule: Schedule,
  formatter: Intl.DateTimeFormat,
  instant: number,
  open: boolean,
) {
  // The split at the week boundary is continuous when both sides are open.
  const wraps = schedule[0]![0] === 0 && schedule.at(-1)![1] * minute === week;
  const boundaries = schedule
    .map(([start, end]) => (open ? end * minute : start * minute))
    .filter(boundary => !wraps || (boundary !== 0 && boundary !== week));

  let cursor = instant;

  for (;;) {
    const local = localWeekTime(formatter, cursor);
    const distance = Math.min(
      ...boundaries.map(boundary => {
        const elapsed = (boundary - local + week) % week;
        return elapsed || week;
      }),
    );
    const target = cursor + distance;

    const sameOffset = (at: number) =>
      localWeekTime(formatter, at) === (local + at - cursor) % week;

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

    if (isOpen(schedule, localWeekTime(formatter, after)) !== open) {
      return after;
    }

    cursor = after;
  }
}

function localWeekFormatter(timeZone: string) {
  try {
    return new Intl.DateTimeFormat('en-GB', {
      timeZone,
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

function formatChangeTime(local: number, nextLocal: number, elapsed: number) {
  const nextDay = Math.floor(nextLocal / day);
  const minuteOfDay = Math.floor((nextLocal % day) / minute);
  const hour = String(Math.floor(minuteOfDay / 60)).padStart(2, '0');
  const minutes = String(minuteOfDay % 60).padStart(2, '0');
  const weekday =
    elapsed >= 6 * day || nextDay !== Math.floor(local / day)
      ? `${weekdays[nextDay]} `
      : '';
  return `${weekday}at ${hour}:${minutes}`;
}

export function formatOpeningStatus(
  {
    businessStatus,
    timeZone,
    hoursWeeklyOpen,
  }: Pick<Place, 'businessStatus' | 'timeZone' | 'hoursWeeklyOpen'>,
  now: number,
): OpeningStatus | null {
  if (
    businessStatus === 'CLOSED_TEMPORARILY' ||
    businessStatus === 'CLOSED_PERMANENTLY'
  ) {
    return {kind: 'closed', label: 'Closed'};
  }

  if (!hoursWeeklyOpen) {
    return null;
  }

  if (hoursWeeklyOpen.length === 0) {
    return {kind: 'closed', label: 'Closed'};
  }

  if (
    hoursWeeklyOpen.length === 1 &&
    hoursWeeklyOpen[0]![0] === 0 &&
    hoursWeeklyOpen[0]![1] * minute === week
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

  const local = localWeekTime(formatter, now);
  const open = isOpen(hoursWeeklyOpen, local);
  const next = nextChange(hoursWeeklyOpen, formatter, now, open);
  const soon = next - now <= 30 * minute;
  const nextLocal = localWeekTime(formatter, next);
  const at = formatChangeTime(local, nextLocal, next - now);

  if (open) {
    return soon
      ? {kind: 'closes-soon', label: 'Closes soon', detail: at}
      : {kind: 'open', label: 'Open', detail: `closes ${at}`};
  }

  return soon
    ? {kind: 'opens-soon', label: 'Opens soon', detail: at}
    : {kind: 'closed', label: 'Closed', detail: `opens ${at}`};
}
