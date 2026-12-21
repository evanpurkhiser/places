const emojiFonts =
  '"Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif';

const correction = 0.6;
const contrastMix = 0.25;
const rimGap = 1.5;

let glyphContext: OffscreenCanvasRenderingContext2D | null;

// Work in bitmap pixels so the alignment reflects the platform's actual artwork.
type Bitmap = Pick<ImageData, 'data' | 'width' | 'height'>;

function opticalOffset({data, width, height}: Bitmap, background: Uint8ClampedArray) {
  const [red, green, blue] = background;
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

    const x = centerX - ((i / 4) % width);
    const y = centerY - Math.floor(i / 4 / width);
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
  const centerX = (width - 1) / 2 - x;
  const centerY = (height - 1) / 2 - y;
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
  pixelRatio: number,
) {
  const size = target.canvas.width;
  const context = (glyphContext ??= new OffscreenCanvas(size, size).getContext('2d', {
    willReadFrequently: true,
  }));

  if (!context) {
    return;
  }

  context.reset();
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

  const fit = (radius * 2 * pixelRatio) / diameter;
  context.translate(size / 2, size / 2);
  context.scale(fit, fit);
  context.fillText(emoji, (left - right) / 2, (top - bottom) / 2);

  const pixels = context.getImageData(0, 0, size, size);
  const {x, y, scale} = emojiPlacement(
    pixels,
    target.getImageData(size / 2, size / 2, 1, 1).data,
    (radius - rimGap) * pixelRatio,
  );

  target.save();
  target.scale(scale / pixelRatio, scale / pixelRatio);
  target.drawImage(context.canvas, x - size / 2, y - size / 2);
  target.restore();
}
