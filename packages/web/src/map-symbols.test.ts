import {expect, it} from 'vitest';

import {pinProperties} from './map-symbols.ts';

it('keys sprites by theme, color and emoji while sizing each feature independently', () => {
  expect(pinProperties('dark', '☕')).toEqual({
    icon: 'place-pin:dark::☕',
    opacity: 1,
    scale: 0.6,
  });
  expect(
    pinProperties('light', '☕', {color: 'gold', icon: '⭐', size: 'large', opacity: 0}),
  ).toEqual({icon: 'place-pin:light:#e7a122:⭐', opacity: 0, scale: 0.9});
});

it('uses the same pin for a palette color and its explicit hex value', () => {
  expect(pinProperties('dark', '☕', {color: 'blue'})).toEqual(
    pinProperties('dark', '☕', {color: '#3979de'}),
  );
});
