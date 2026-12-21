import {expect, it} from 'vitest';

import {parseBounds, parseMapView} from './map-view.ts';

it('round trips a map center and fractional zoom', () => {
  const view = {latitude: 40.726, longitude: -74.002, zoom: 13.25};
  expect(parseMapView.parse(parseMapView.serialize(view))).toEqual(view);
});

it.each(['', '1,2', '1,,3', 'a,2,3', '91,0,5', '0,-181,5', '0,0,23'])(
  'ignores invalid map views (%s)',
  value => expect(parseMapView.parse(value)).toBeNull(),
);

it('reads bounds in west, south, east, north order', () => {
  expect(parseBounds.parse('120,24,122,26')).toEqual([120, 24, 122, 26]);
});

it.each(['1,2,3', '0,0,181,1', '2,0,1,1', '0,1,2,1'])(
  'rejects invalid bounds %s',
  value => expect(parseBounds.parse(value)).toBeNull(),
);
