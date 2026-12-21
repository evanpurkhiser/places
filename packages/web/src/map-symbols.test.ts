import type {Map} from 'maplibre-gl';
import {afterEach, expect, it, vi} from 'vitest';

import {pinProperties, pinStylesById, registerMapImages} from './map-symbols.ts';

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

vi.mock('./pin-emoji.ts', () => ({drawPinEmoji: vi.fn()}));

afterEach(() => {
  vi.unstubAllGlobals();
});

it('supplies pins and hatches during the first missing image request', () => {
  const image = {width: 96, height: 96};
  const context = {
    scale: vi.fn(),
    translate: vi.fn(),
    beginPath: vi.fn(),
    arc: vi.fn(),
    save: vi.fn(),
    fill: vi.fn(),
    restore: vi.fn(),
    stroke: vi.fn(),
    strokeStyle: '',
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    getImageData: () => image,
  };
  vi.stubGlobal(
    'OffscreenCanvas',
    class {
      getContext() {
        return context;
      }
    },
  );

  const map = {
    setMissingStyleImageResolver: vi.fn<Map['setMissingStyleImageResolver']>(),
    addImage: vi.fn<Map['addImage']>(),
  };
  const detach = registerMapImages(map);
  const [[resolve]] = map.setMissingStyleImageResolver.mock.calls;
  const id = pinProperties('light', '☕', {color: 'green'}).icon;
  resolve?.(id);

  expect(map.addImage).toHaveBeenCalledWith(id, image, {pixelRatio: 2});

  resolve?.('area-hatch:#4c9d52');
  expect(context.strokeStyle).toBe('#4c9d52');
  expect(map.addImage).toHaveBeenCalledWith('area-hatch:#4c9d52', image, {pixelRatio: 2});

  detach();
  expect(map.setMissingStyleImageResolver).toHaveBeenLastCalledWith(null);
});
