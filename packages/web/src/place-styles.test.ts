import {expect, it} from 'vitest';

import {pinStylesById} from './place-styles.ts';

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
