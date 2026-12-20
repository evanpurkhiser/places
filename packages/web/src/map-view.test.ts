import {expect, it} from 'vitest';

import {parseMapView} from './map-view.ts';

it('round trips a map center and fractional zoom', () => {
  const view = {latitude: 40.726, longitude: -74.002, zoom: 13.25};
  expect(parseMapView.parse(parseMapView.serialize(view))).toEqual(view);
});

it.each(['', '1,2', '1,,3', 'a,2,3', '91,0,5', '0,-181,5', '0,0,23'])(
  'ignores invalid map views (%s)',
  value => expect(parseMapView.parse(value)).toBeNull(),
);
