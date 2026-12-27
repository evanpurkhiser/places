import {describe, expect, it} from 'vitest';

import {
  formatPlaceClock,
  openingHours,
  type PlaceHours,
  schedulePosition,
  weeklyHours,
} from './opening-status.ts';

const weekdayHours: PlaceHours = {
  businessStatus: 'OPERATIONAL',
  timeZone: 'America/New_York',
  hoursWeeklyOpen: [
    [1440 + 9 * 60, 1440 + 18 * 60],
    [3 * 1440 + 6 * 60 + 30, 3 * 1440 + 18 * 60],
  ],
};

describe('openingHours', () => {
  it.each(['CLOSED_TEMPORARILY', 'CLOSED_PERMANENTLY'] as const)(
    'suppresses regular hours for a %s place',
    businessStatus => {
      const place = {...weekdayHours, businessStatus};
      expect(openingHours(place, Date.parse('2026-12-07T16:00:00Z'))).toEqual({
        status: {kind: 'closed', label: 'Closed'},
        schedule: null,
      });
    },
  );

  it.each([
    ['2026-12-07T13:29:59Z', {kind: 'closed', label: 'Closed', detail: 'opens at 09:00'}],
    [
      '2026-12-07T13:30:00Z',
      {kind: 'opens-soon', label: 'Opens soon', detail: 'at 09:00'},
    ],
    ['2026-12-07T14:00:00Z', {kind: 'open', label: 'Open', detail: 'closes at 18:00'}],
    [
      '2026-12-07T22:30:00Z',
      {kind: 'closes-soon', label: 'Closes soon', detail: 'at 18:00'},
    ],
    [
      '2026-12-07T23:00:00Z',
      {kind: 'closed', label: 'Closed', detail: 'opens Wednesday at 06:30'},
    ],
  ])('formats the status in the place time zone at %s', (instant, status) => {
    expect(openingHours(weekdayHours, Date.parse(instant))).toEqual({
      status,
      schedule: weekdayHours.hoursWeeklyOpen,
    });
  });

  it('names the weekday when the next opening is on the same weekday a week later', () => {
    const schedule: PlaceHours = {
      ...weekdayHours,
      hoursWeeklyOpen: [weekdayHours.hoursWeeklyOpen![0]!],
    };

    expect(openingHours(schedule, Date.parse('2026-12-07T23:00:00Z'))?.status).toEqual({
      kind: 'closed',
      label: 'Closed',
      detail: 'opens Monday at 09:00',
    });
  });

  it('keeps a continuous overnight shift open across the week boundary', () => {
    const schedule = {
      ...weekdayHours,
      hoursWeeklyOpen: [
        [0, 60],
        [10020, 10080],
      ] satisfies PlaceHours['hoursWeeklyOpen'],
    };

    expect(openingHours(schedule, Date.parse('2026-12-06T04:45:00Z'))?.status).toEqual({
      kind: 'open',
      label: 'Open',
      detail: 'closes Sunday at 01:00',
    });
  });

  it('uses elapsed time across the spring clock jump', () => {
    const schedule = {
      ...weekdayHours,
      hoursWeeklyOpen: [[195, 240]] satisfies PlaceHours['hoursWeeklyOpen'],
    };

    expect(openingHours(schedule, Date.parse('2026-03-08T06:50:00Z'))?.status).toEqual({
      kind: 'opens-soon',
      label: 'Opens soon',
      detail: 'at 03:15',
    });
  });

  it('reopens when the fall clock jump repeats an open period', () => {
    const schedule = {
      ...weekdayHours,
      hoursWeeklyOpen: [[30, 90]] satisfies PlaceHours['hoursWeeklyOpen'],
    };

    expect(openingHours(schedule, Date.parse('2026-11-01T05:45:00Z'))?.status).toEqual({
      kind: 'opens-soon',
      label: 'Opens soon',
      detail: 'at 01:00',
    });
  });

  it.each<[Partial<PlaceHours>, ReturnType<typeof openingHours>]>([
    [
      {businessStatus: 'CLOSED_TEMPORARILY', hoursWeeklyOpen: null},
      {status: {kind: 'closed', label: 'Closed'}, schedule: null},
    ],
    [{hoursWeeklyOpen: []}, {status: {kind: 'closed', label: 'Closed'}, schedule: null}],
    [
      {hoursWeeklyOpen: [[0, 10080]], timeZone: null},
      {status: {kind: 'open', label: 'Open'}, schedule: [[0, 10080]]},
    ],
    [{hoursWeeklyOpen: null}, null],
    [{timeZone: null}, null],
    [{timeZone: 'invalid'}, null],
  ])('handles availability without a next change (%j)', (overrides, expected) => {
    const place = {...weekdayHours, ...overrides};

    expect(openingHours(place, Date.parse('2026-12-07T16:00:00Z'))).toEqual(expected);
  });
});

describe('weeklyHours', () => {
  it('keeps split shifts and Saturday overnight hours on the opening day', () => {
    const {days, min, max} = weeklyHours([
      [0, 120],
      [9360, 9540],
      [9660, 10080],
    ]);
    expect(days[5]).toEqual({
      day: 'Saturday',
      shifts: [
        {start: 720, end: 900, label: '12:00 – 15:00'},
        {start: 1020, end: 1560, label: '17:00 – 26:00'},
      ],
    });
    expect(days[6]).toEqual({day: 'Sunday', shifts: []});
    expect([min, max]).toEqual([720, 1560]);
  });

  it('shows full days within continuous stretches', () => {
    const {days} = weeklyHours([[1440 + 540, 4 * 1440 - 60]]);
    expect(days.slice(0, 3).map(day => day.shifts[0]?.label)).toEqual([
      '09:00 – 24:00',
      'Open 24 hours',
      '00:00 – 23:00',
    ]);
    expect(weeklyHours([[0, 10080]]).days.map(day => day.shifts[0]?.label)).toEqual(
      Array.from({length: 7}, () => 'Open 24 hours'),
    );
  });

  it('highlights the opening day until the overnight shift closes across the week boundary', () => {
    const {days} = weeklyHours([
      [0, 120],
      [9660, 10080],
    ]);
    const highlight = (instant: string) =>
      schedulePosition(days, 'Asia/Tokyo', Date.parse(instant));

    expect(highlight('2026-12-06T01:00:00+09:00')).toEqual({
      day: 'Saturday',
      minute: 25 * 60,
    });
    expect(highlight('2026-12-06T01:59:59+09:00')).toEqual({
      day: 'Saturday',
      minute: 26 * 60 - 1,
    });
    expect(highlight('2026-12-06T02:00:00+09:00')).toEqual({day: 'Sunday', minute: 120});
  });

  it('wraps from Monday to Sunday using the local time', () => {
    const {days} = weeklyHours([[1020, 1560]]);
    expect(
      schedulePosition(days, 'Asia/Tokyo', Date.parse('2026-12-06T16:00:00Z')),
    ).toEqual({day: 'Sunday', minute: 25 * 60});
    expect(
      schedulePosition(days, 'Asia/Tokyo', Date.parse('2026-12-06T18:00:00Z')),
    ).toEqual({day: 'Monday', minute: 180});
  });
});

describe('formatPlaceClock', () => {
  const now = Date.parse('2026-12-06T15:34:00Z');

  it('shows the local clock after midnight in another time zone', () => {
    expect(formatPlaceClock('Asia/Tokyo', now, 'America/New_York')).toBe('GMT+9 (0:34)');
  });

  it('omits the clock in the viewer’s time zone', () => {
    expect(formatPlaceClock('Asia/Tokyo', now, 'Asia/Tokyo')).toBeNull();
  });
});
