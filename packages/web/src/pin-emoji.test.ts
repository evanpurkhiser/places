import {describe, expect, it} from 'vitest';

import {emojiPlacement} from './pin-emoji.ts';

const white = new Uint8ClampedArray([255, 255, 255]);

function bitmap(...rows: number[][]) {
  const data = new Uint8ClampedArray(
    rows.flat().flatMap(value => [value, value, value, value === 0 ? 0 : 255]),
  );
  return {data, width: rows[0].length, height: rows.length};
}

describe('pin emoji placement', () => {
  it('partially corrects a top-heavy silhouette even with zero contrast', () => {
    const pixels = bitmap([255, 255, 255], [0, 255, 0], [0, 0, 0]);
    const {x, y, scale} = emojiPlacement(pixels, white, 4);
    expect(x).toBe(0);
    expect(y).toBeCloseTo(0.45);
    expect(scale).toBe(1);
  });

  it('shifts contrasting artwork toward the center', () => {
    const pixels = bitmap([255, 0, 1]);
    expect(emojiPlacement(pixels, white, 2).x).toBeCloseTo(-0.15);
    expect(emojiPlacement(pixels, new Uint8ClampedArray([1, 1, 1]), 2).x).toBeCloseTo(
      0.15,
    );
  });

  it('fits diagonal artwork to the circle after shifting', () => {
    const pixels = bitmap([255, 0, 0], [0, 0, 0], [0, 255, 255]);
    const {x, y, scale} = emojiPlacement(pixels, white, 1);
    expect(x).toBe(0);
    expect(y).toBeCloseTo(-0.2);
    expect(scale).toBeCloseTo(1 / Math.hypot(1, 1.2));
  });
});
