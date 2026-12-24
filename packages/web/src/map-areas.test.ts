import {expect, it} from 'vitest';

import type {AreaOverlay} from '@places/common/contract/area';

import {areaFeatures} from './map-areas.ts';

const geometry: AreaOverlay['geometry'] = {
  type: 'Polygon',
  coordinates: [
    [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 0],
    ],
  ],
};

it.each([
  [undefined, '#e35455'],
  ['green', '#4c9d52'],
  ['#123abc', '#123abc'],
] as const)(
  'uses one color for the outline, fill and hatching of a %s exclusion',
  (color, tint) => {
    const {features} = areaFeatures({geometry, excluded: true, color, parts: []});
    expect(features).toMatchObject([
      {geometry, properties: {fill: tint, hatch: `area-hatch:${tint}`, opacity: 0.03}},
      {geometry, properties: {outline: tint, excluded: true}},
    ]);
  },
);

it('draws the clipped fill once and strokes only the supplied boundary segments', () => {
  const {features} = areaFeatures({
    geometry,
    excluded: false,
    parts: [
      {
        surface: geometry,
        edges: {
          type: 'MultiLineString',
          coordinates: [
            [
              [0, 0],
              [1, 0],
              [1, 1],
            ],
          ],
        },
        excluded: false,
        color: 'blue',
      },
      {
        surface: null,
        edges: {
          type: 'MultiLineString',
          coordinates: [
            [
              [1, 1],
              [0, 0],
            ],
          ],
        },
        excluded: true,
        color: 'orange',
      },
    ],
  });
  expect(features.map(f => f.properties)).toEqual([
    {fill: '#3979de', opacity: 0.13, hatch: null},
    {outline: '#3979de', excluded: false},
    {outline: '#ea793b', excluded: true},
  ]);
});
