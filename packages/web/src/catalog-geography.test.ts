import {expect, it} from 'vitest';

import {decodeCatalogCoordinates} from './catalog-geography.ts';

it('decodes the WGS 84 point sent by Electric in either byte order', () => {
  const point = {longitude: -74.004, latitude: 40.728};

  expect(
    decodeCatalogCoordinates('0101000020E6100000C74B3789418052C077BE9F1A2F5D4440'),
  ).toEqual(point);
  expect(
    decodeCatalogCoordinates('0020000001000010E6C052804189374BC740445D2F1A9FBE77'),
  ).toEqual(point);
});
