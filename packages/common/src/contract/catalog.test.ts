import {describe, expect, it} from 'vitest';

import {catalogPlace} from './catalog.ts';

const place = {
  id: '9a7ea5ad-40be-453d-b968-22b009da0d66',
  name: 'Coffee Shop',
  googlePlaceId: 'place-id',
  formattedAddress: '1 Main Street',
  coordinates: '0101000020E610000000000000000000000000000000000000',
  userNote: null,
  createdAt: '2026-12-01T00:00:00.000Z',
};

describe('catalog place hours', () => {
  it.each([
    [
      '{[0,60),[10020,10080)}',
      [
        [0, 60],
        [10020, 10080],
      ],
    ],
    ['{}', []],
    [[[1440, 1500]], [[1440, 1500]]],
    [null, null],
  ])('normalizes the catalog hours %j', (hoursWeeklyOpen, expected) => {
    expect(catalogPlace.parse({...place, hoursWeeklyOpen}).hoursWeeklyOpen).toEqual(
      expected,
    );
  });

  it('accepts catalog rows from before hours were available', () => {
    expect(catalogPlace.parse(place)).toMatchObject({
      businessStatus: null,
      hoursWeeklyOpen: null,
      timeZone: null,
    });
  });
});
