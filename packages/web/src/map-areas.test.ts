import type {AreaOverlay} from '@places/common/contract/area';
import {expect, it} from 'vitest';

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

it('uses the combined surface for both fill and outline of a single exclusion', () => {
  const {features} = areaFeatures({geometry, excluded: true, style: {}, parts: []});
  expect(features).toMatchObject([
    {geometry, properties: {fill: '#e35455', hatch: 'area-hatch:#e35455', opacity: 0.03}},
    {geometry, properties: {outline: '#e35455', excluded: true}},
  ]);
});

it.each([
  [{outline: 'green'}, '#4c9d52'],
  [{outline: 'green', fill: 'blue'}, '#3979de'],
  [{fill: '#123abc'}, '#123abc'],
] as const)('hatches exclusions with the resolved fill for %o', (style, fill) => {
  const {features} = areaFeatures({geometry, excluded: true, style, parts: []});
  expect(features[0]?.properties).toMatchObject({fill, hatch: `area-hatch:${fill}`});
});

it('draws the clipped fill once and strokes only the supplied boundary segments', () => {
  const {features} = areaFeatures({
    geometry,
    excluded: false,
    style: {},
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
        style: {fill: 'blue'},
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
        style: {outline: 'orange'},
      },
    ],
  });
  expect(features.map(f => f.properties)).toEqual([
    {fill: '#3979de', opacity: 0.13},
    {outline: '#079e9a', excluded: false},
    {outline: '#ea793b', excluded: true},
  ]);
});
