import {describe, expect, it} from 'vitest';

import {openingHours, type PlaceHours} from './opening-status.ts';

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
