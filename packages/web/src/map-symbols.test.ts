import type {Map} from 'maplibre-gl';
import {afterEach, expect, it, vi} from 'vitest';

import {pinProperties, pinStylesById, registerMapImages} from './map-symbols.ts';

it('keys sprites by theme, variant, color and emoji', () => {
  expect(pinProperties('dark', '☕')).toEqual({
    selected: false,
    focused: false,
    icon: 'place-pin:dark:normal::☕',
    opacity: 1,
    scale: 0.6,
  });
  const large = pinProperties('light', '☕', {
    color: 'gold',
    icon: '⭐',
    variant: 'large',
    opacity: 0,
  });

  expect(large).toEqual({
    selected: false,
    focused: false,
    icon: 'place-pin:light:large:#e7a122:⭐',
    opacity: 0,
    scale: 0.9,
  });
});

it('uses the focused style for selection while preserving pin annotations', () => {
  const style = {color: 'gold', icon: '⭐', opacity: 0.5};
  const focused = pinProperties('light', '☕', {...style, variant: 'focused'});

  expect(focused).toMatchObject({focused: true, selected: false});
  expect(pinProperties('light', '☕', {...style, variant: 'large'}, true)).toEqual({
    ...focused,
    selected: true,
  });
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

it.each([
  ['focused', 2, 131],
  ['normal', 2, 58],
  ['large', 2, 86],
  ['large', 3, 130],
] as const)(
  'renders %s pins at %ix on the first request',
  (variant, pixelRatio, size) => {
    const context = {
      scale: vi.fn(),
      translate: vi.fn(),
      beginPath: vi.fn(),
      arc: vi.fn(),
      arcTo: vi.fn(),
      closePath: vi.fn(),
      save: vi.fn(),
      fill: vi.fn(),
      restore: vi.fn(),
      stroke: vi.fn(),
      getImageData: (_x: number, _y: number, width: number, height: number) => ({
        width,
        height,
      }),
    };
    vi.stubGlobal(
      'OffscreenCanvas',
      class {
        readonly width: number;

        constructor(width: number) {
          this.width = width;
        }

        getContext() {
          return {...context, canvas: this};
        }
      },
    );

    const map = {
      getPixelRatio: () => pixelRatio,
      setMissingStyleImageResolver: vi.fn<Map['setMissingStyleImageResolver']>(),
      addImage: vi.fn<Map['addImage']>(),
    };
    const detach = registerMapImages(map);
    const [[resolve]] = map.setMissingStyleImageResolver.mock.calls;
    const id = pinProperties('light', '☕', {color: 'green', variant}).icon;
    resolve?.(id);

    expect(map.addImage).toHaveBeenCalledWith(
      id,
      {width: size, height: size},
      {pixelRatio},
    );

    detach();
    expect(map.setMissingStyleImageResolver).toHaveBeenLastCalledWith(null);
  },
);

it('keeps the hatch spacing independent of the map pixel ratio', () => {
  const image = {width: 12, height: 12};
  const context = {
    strokeStyle: '',
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    stroke: vi.fn(),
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
    getPixelRatio: () => 3,
    setMissingStyleImageResolver: vi.fn<Map['setMissingStyleImageResolver']>(),
    addImage: vi.fn<Map['addImage']>(),
  };
  const detach = registerMapImages(map);
  const [[resolve]] = map.setMissingStyleImageResolver.mock.calls;
  resolve?.('area-hatch:#4c9d52');

  expect(context.strokeStyle).toBe('#4c9d52');
  expect(map.addImage).toHaveBeenCalledWith('area-hatch:#4c9d52', image, {pixelRatio: 2});
  detach();
});
