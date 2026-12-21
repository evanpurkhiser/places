import type {MapColorName} from '@places/common/contract/map-color';
import type {PinAnnotation, PinStyle} from '@places/common/contract/pin';
import type {Map as MapLibreMap, SymbolLayerSpecification} from 'maplibre-gl';

import {createPinCanvas} from './pin-canvas.ts';
import {drawPinEmoji} from './pin-emoji.ts';

const pinThemes = {
  light: {
    background: '#ffffff',
    border: '#b8bfbb',
    glyph: '#61785a',
    shadow: '#20282266',
  },
  dark: {background: '#3b4046', border: '#9199a1', glyph: '#c0d9b6', shadow: '#000000b3'},
};

const palette = {
  red: '#e35455',
  orange: '#ea793b',
  gold: '#e7a122',
  yellow: '#edc733',
  green: '#4c9d52',
  teal: '#079e9a',
  blue: '#3979de',
  purple: '#9058ce',
  pink: '#d85894',
  black: '#252932',
  white: '#ffffff',
  gray: '#808996',
} satisfies Record<MapColorName, string>;

const mapColors = new Map(Object.entries(palette));

export function mapColor(color: string) {
  return mapColors.get(color) ?? color;
}

const pinImageSize = 48;
const imagePixelRatio = 2;

const bitmapSize = pinImageSize * imagePixelRatio;
const strokeAndShadowPadding = 5;
const pinRadius = pinImageSize / 2 - strokeAndShadowPadding;
const getPinContext = createPinCanvas();

const scales = {normal: 0.6, large: 0.9};

export function pinStylesById(annotations: PinAnnotation[]) {
  const styles = new Map<string, PinStyle>();

  for (const {ids, style} of annotations) {
    for (const id of ids) {
      styles.set(id, style);
    }
  }

  return styles;
}

export function pinProperties(
  scheme: keyof typeof pinThemes,
  emoji = '',
  style: PinStyle = {},
) {
  const {color = ''} = style;

  return {
    icon: `place-pin:${scheme}:${mapColor(color)}:${style.icon ?? emoji}`,
    scale: scales[style.variant ?? 'normal'],
    opacity: style.opacity ?? 1,
  };
}

export function registerMapImages(
  map: Pick<MapLibreMap, 'setMissingStyleImageResolver' | 'addImage'>,
) {
  // MapLibre waits for the resolver before completing the current image request.
  map.setMissingStyleImageResolver(id => {
    const image = pinImage(id) ?? exclusionPattern(id);

    if (image) {
      map.addImage(id, image, {pixelRatio: imagePixelRatio});
    }
  });

  return () => {
    map.setMissingStyleImageResolver(null);
  };
}

export const hatchPrefix = 'area-hatch:';

function exclusionPattern(id: string) {
  if (!id.startsWith(hatchPrefix)) {
    return null;
  }

  const tile = new OffscreenCanvas(12, 12);
  const context = tile.getContext('2d')!;
  context.strokeStyle = id.slice(hatchPrefix.length);
  context.lineWidth = 1.5;
  context.moveTo(-6, 12);
  context.lineTo(12, -6);
  context.moveTo(0, 18);
  context.lineTo(18, 0);
  context.stroke();
  return context.getImageData(0, 0, tile.width, tile.height);
}

// Canvas sprites preserve the platform's color emoji in MapLibre's collision system.
function pinImage(id: string) {
  const scheme = /^place-pin:(light|dark):([^:]*):/.exec(id);

  if (!scheme) {
    return null;
  }

  const theme = scheme[1] === 'dark' ? pinThemes.dark : pinThemes.light;
  const context = getPinContext(bitmapSize);

  if (!context) {
    return null;
  }

  context.scale(imagePixelRatio, imagePixelRatio);
  context.translate(pinImageSize / 2, pinImageSize / 2);

  drawPinBackground(context, theme, scheme[2]);

  const emoji = id.slice(scheme[0].length);

  if (emoji) {
    drawPinEmoji(
      context,
      emoji,
      theme.glyph,
      pinRadius - context.lineWidth / 2,
      imagePixelRatio,
    );
  } else {
    drawDefaultPin(context, theme.glyph);
  }

  return context.getImageData(0, 0, bitmapSize, bitmapSize);
}

function drawPinBackground(
  context: OffscreenCanvasRenderingContext2D,
  theme: (typeof pinThemes)[keyof typeof pinThemes],
  color: string,
) {
  context.beginPath();
  context.arc(0, 0, pinRadius, 0, Math.PI * 2);
  context.fillStyle = theme.background;

  if (color) {
    context.fillStyle = `color-mix(in srgb, ${color} 23%, ${theme.background})`;
  }

  context.save();
  // Canvas shadows use bitmap pixels regardless of the current transform.
  context.shadowColor = theme.shadow;
  context.shadowBlur = 3 * imagePixelRatio;
  context.shadowOffsetY = 1.5 * imagePixelRatio;
  context.fill();
  context.restore();

  context.strokeStyle = color || theme.border;
  context.lineWidth = color ? 2 : 1.25;
  context.stroke();
}

function drawDefaultPin(context: OffscreenCanvasRenderingContext2D, color: string) {
  context.strokeStyle = color;
  context.translate(-12, -12);
  context.lineWidth = 2;
  context.lineCap = context.lineJoin = 'round';
  context.stroke(new Path2D('M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0Z'));
  context.beginPath();
  context.arc(12, 10, 3, 0, Math.PI * 2);
  context.stroke();
}

export const labelLayout: SymbolLayerSpecification['layout'] = {
  'text-field': ['get', 'name'],
  'text-font': ['Open Sans Regular', 'Noto Sans Regular'],
  'text-size': 11,
  'text-anchor': 'top',
  'text-offset': [
    'case',
    ['==', ['get', 'scale'], scales.large],
    ['literal', [0, 2.4]],
    ['literal', [0, 1.8]],
  ],
  'text-max-width': 12,
  'text-padding': 3,
  'text-allow-overlap': false,
  'symbol-sort-key': ['case', ['get', 'selected'], 0, 1],
};
