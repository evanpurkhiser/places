import type {SymbolLayerSpecification} from 'maplibre-gl';

const pinThemes = {
  light: {
    background: '#ffffff',
    border: '#b8bfbb',
    glyph: '#61785a',
    shadow: '#20282266',
  },
  dark: {background: '#3b4046', border: '#9199a1', glyph: '#c0d9b6', shadow: '#000000b3'},
};

const pinImageSize = 48;
const pinPixelRatio = 2;

export const pinImageId = (colorScheme: keyof typeof pinThemes, emoji = '') =>
  `place-pin:${colorScheme}:${emoji}`;

// Canvas sprites preserve the platform's color emoji in MapLibre's collision system.
export function pinImage(id: string) {
  const scheme = /^place-pin:(light|dark):/.exec(id);

  if (!scheme) {
    return null;
  }

  const theme = scheme[1] === 'dark' ? pinThemes.dark : pinThemes.light;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = pinImageSize * pinPixelRatio;
  const context = canvas.getContext('2d');

  if (!context) {
    return null;
  }

  context.scale(pinPixelRatio, pinPixelRatio);
  context.translate(pinImageSize / 2, pinImageSize / 2);
  drawPinBackground(context, theme);

  const emoji = id.slice(scheme[0].length);
  drawPinGlyph(context, emoji, theme.glyph);

  return context.getImageData(0, 0, canvas.width, canvas.height);
}

function drawPinBackground(
  context: CanvasRenderingContext2D,
  theme: (typeof pinThemes)[keyof typeof pinThemes],
) {
  context.beginPath();
  context.arc(0, 0, 19, 0, Math.PI * 2);
  context.fillStyle = theme.background;
  context.save();
  // Canvas shadows use bitmap pixels regardless of the current transform.
  context.shadowColor = theme.shadow;
  context.shadowBlur = 3 * pinPixelRatio;
  context.shadowOffsetY = 1.5 * pinPixelRatio;
  context.fill();
  context.restore();
  context.strokeStyle = theme.border;
  context.lineWidth = 1.25;
  context.stroke();
}

function drawPinGlyph(context: CanvasRenderingContext2D, emoji: string, color: string) {
  context.fillStyle = color;
  context.strokeStyle = color;

  if (emoji) {
    context.font =
      '25px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif';
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.fillText(emoji, 0, 1);
  } else {
    context.translate(-12, -12);
    context.lineWidth = 2;
    context.lineCap = context.lineJoin = 'round';
    context.stroke(new Path2D('M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0Z'));
    context.beginPath();
    context.arc(12, 10, 3, 0, Math.PI * 2);
    context.stroke();
  }
}

export const labelLayout: SymbolLayerSpecification['layout'] = {
  'text-field': ['get', 'name'],
  'text-font': ['Open Sans Regular', 'Noto Sans Regular'],
  'text-size': 11,
  'text-anchor': 'top',
  'text-offset': [0, 1.8],
  'text-max-width': 12,
  'text-padding': 3,
  'text-allow-overlap': false,
  'symbol-sort-key': ['case', ['get', 'selected'], 0, 1],
};
