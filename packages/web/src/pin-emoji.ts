import {createPinCanvas} from './pin-canvas.ts';

const emojiFonts =
  '"Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif';

const correction = 0.6;
const contrastMix = 0.25;
const rimGap = 1.5;

const getGlyphContext = createPinCanvas();

// Work in bitmap pixels so the alignment reflects the platform's actual artwork.
type Bitmap = Pick<ImageData, 'data' | 'width' | 'height'>;

function opticalOffset({data, width, height}: Bitmap, background: Uint8ClampedArray) {
  const [red, green, blue] = background;

  // Pixel centers run from 0 to width - 1, so a 96px bitmap centers on 47.5.
  const centerX = (width - 1) / 2;
  const centerY = (height - 1) / 2;
  let mass = 0,
    massX = 0,
    massY = 0;
  let contrast = 0,
    contrastX = 0,
    contrastY = 0;

  for (let i = 0; i < data.length; i += 4) {
    const alpha = data[i + 3];

    if (!alpha) {
      continue;
    }

    // Each RGBA pixel contributes the shift that would bring it to the center.
    // A top-heavy glyph therefore produces a positive (downward) y offset.
    const x = centerX - ((i / 4) % width);
    const y = centerY - Math.floor(i / 4 / width);

    // Opacity measures the silhouette. Weighting it by RGB distance from the
    // pin fill gives prominent details more influence than faint ones like steam.
    const weight =
      alpha * Math.hypot(data[i] - red, data[i + 1] - green, data[i + 2] - blue);

    mass += alpha;
    massX += x * alpha;
    massY += y * alpha;
    contrast += weight;
    contrastX += x * weight;
    contrastY += y * weight;
  }

  if (!mass) {
    return {x: 0, y: 0};
  }

  // Divide each sum of weighted shifts by its own total weight before blending.
  // Apply only part of the result so a heart still has room below its tip.
  function offset(moment: number, weightedMoment: number) {
    const mean = moment / mass;
    const weighted = contrast ? weightedMoment / contrast : mean;

    return correction * (mean + contrastMix * (weighted - mean));
  }

  return {x: offset(massX, contrastX), y: offset(massY, contrastY)};
}

export function emojiPlacement(
  bitmap: Bitmap,
  background: Uint8ClampedArray,
  radius: number,
) {
  const {x, y} = opticalOffset(bitmap, background);
  const {data, width, height} = bitmap;

  // Moving the glyph by (x, y) moves the pin center by (-x, -y) in glyph space.
  const centerX = (width - 1) / 2 - x;
  const centerY = (height - 1) / 2 - y;

  // Track squared distances so we only take one square root. Starting at the
  // available radius squared caps the scale at 1 for glyphs that already fit.
  let extent = radius ** 2;

  // Fit the shifted silhouette inside the rim, ignoring faint antialiasing.
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] <= 0.35 * 255) {
      continue;
    }

    const dx = centerX - ((i / 4) % width);
    const dy = centerY - Math.floor(i / 4 / width);
    extent = Math.max(extent, dx * dx + dy * dy);
  }

  return {x, y, scale: radius / Math.sqrt(extent)};
}

export function drawPinEmoji(
  target: OffscreenCanvasRenderingContext2D,
  emoji: string,
  color: string,
  radius: number,
  pixelsPerUnit: number,
) {
  const size = target.canvas.width;
  const context = getGlyphContext(size);

  if (!context) {
    return;
  }

  context.font = `${radius * 2}px ${emojiFonts}`;
  context.fillStyle = color;
  const {
    actualBoundingBoxLeft: left,
    actualBoundingBoxRight: right,
    actualBoundingBoxAscent: top,
    actualBoundingBoxDescent: bottom,
  } = context.measureText(emoji);
  const diameter = Math.max(left + right, top + bottom);

  if (!diameter) {
    return;
  }

  // The ink spans [-left, right] and [-top, bottom] relative to the text
  // origin. Negating each midpoint centers the ink before optical adjustment.
  const fit = (radius * 2 * pixelsPerUnit) / diameter;
  context.translate(size / 2, size / 2);
  context.scale(fit, fit);
  context.fillText(emoji, (left - right) / 2, (top - bottom) / 2);

  // Sampling the pin center includes any tint from a search annotation.
  const pixels = context.getImageData(0, 0, size, size);
  const {x, y, scale} = emojiPlacement(
    pixels,
    target.getImageData(size / 2, size / 2, 1, 1).data,
    (radius - rimGap) * pixelsPerUnit,
  );

  // Draw the platform glyph at its final bitmap size. The measurement canvas
  // only supplies the optical offset and fit.
  target.save();
  target.setTransform(1, 0, 0, 1, size / 2, size / 2);
  target.font = `${radius * 2 * fit * scale}px ${emojiFonts}`;
  target.fillStyle = color;
  const metrics = target.measureText(emoji);
  target.fillText(
    emoji,
    (metrics.actualBoundingBoxLeft - metrics.actualBoundingBoxRight) / 2 + x * scale,
    (metrics.actualBoundingBoxAscent - metrics.actualBoundingBoxDescent) / 2 + y * scale,
  );
  target.restore();
}
