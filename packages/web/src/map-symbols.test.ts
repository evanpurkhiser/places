import {expect, it} from 'vitest';

import {pinProperties, pinStylesById} from './map-symbols.ts';

it('keys sprites by theme, color and emoji while sizing each feature independently', () => {
  expect(pinProperties('dark', '☕')).toEqual({
    icon: 'place-pin:dark::☕',
    opacity: 1,
    scale: 0.6,
  });
  const large = pinProperties('light', '☕', {
    color: 'gold',
    icon: '⭐',
    variant: 'large',
    opacity: 0,
  });

  expect(large).toEqual({icon: 'place-pin:light:#e7a122:⭐', opacity: 0, scale: 0.9});
});

it('defaults to the normal variant', () => {
  expect(pinProperties('dark', '☕')).toEqual(
    pinProperties('dark', '☕', {variant: 'normal'}),
  );
});

it('uses the same pin for a palette color and its explicit hex value', () => {
  expect(pinProperties('dark', '☕', {color: 'blue'})).toEqual(
    pinProperties('dark', '☕', {color: '#3979de'}),
  );
});

it('shares the resolved style across pins in each group', () => {
  const red = {color: 'red'};
  const blue = {color: 'blue'};
  const styles = pinStylesById([
    {ids: ['a', 'b'], style: red},
    {ids: ['c'], style: blue},
  ]);

  expect(styles.get('a')).toBe(red);
  expect(styles.get('b')).toBe(red);
  expect(styles.get('c')).toBe(blue);
  expect(styles.get('d')).toBeUndefined();
});
