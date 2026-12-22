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
  const {color = '', variant = 'normal'} = style;

  return {
    icon: `place-pin:${scheme}:${variant}:${mapColor(color)}:${style.icon ?? emoji}`,
    scale: scales[variant],
    opacity: style.opacity ?? 1,
  };
}

export function registerMapImages(
  map: Pick<MapLibreMap, 'setMissingStyleImageResolver' | 'addImage' | 'getPixelRatio'>,
) {
  // MapLibre waits for the resolver before completing the current image request.
  map.setMissingStyleImageResolver(id => {
    if (id.startsWith(hatchPrefix)) {
      const color = id.slice(hatchPrefix.length);
      map.addImage(id, exclusionPattern(color), {pixelRatio: 2});
      return;
    }

    const pixelRatio = map.getPixelRatio();
    const gray = id.startsWith(grayPrefix);
    const image = pinImage(gray ? id.slice(grayPrefix.length) : id, pixelRatio);

    if (image) {
      map.addImage(id, gray ? grayscale(image) : image, {pixelRatio});
    }
  });

  return () => {
    map.setMissingStyleImageResolver(null);
  };
}

function grayscale(image: ImageData) {
  const {data} = image;

  for (let i = 0; i < data.length; i += 4) {
    const gray = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    data[i] = gray;
    data[i + 1] = gray;
    data[i + 2] = gray;
  }

  return image;
}

export const grayPrefix = 'gray:';
export const hatchPrefix = 'area-hatch:';

function exclusionPattern(color: string) {
  const tile = new OffscreenCanvas(12, 12);
  const context = tile.getContext('2d')!;
  context.strokeStyle = color;
  context.lineWidth = 1.5;
  context.moveTo(-6, 12);
  context.lineTo(12, -6);
  context.moveTo(0, 18);
  context.lineTo(18, 0);
  context.stroke();
  return context.getImageData(0, 0, tile.width, tile.height);
}

// Canvas sprites preserve the platform's color emoji in MapLibre's collision system.
function pinImage(id: string, pixelRatio: number) {
  const scheme = /^place-pin:(light|dark):(normal|large):([^:]*):/.exec(id);

  if (!scheme) {
    return null;
  }

  const theme = scheme[1] === 'dark' ? pinThemes.dark : pinThemes.light;
  const scale = scheme[2] === 'large' ? scales.large : scales.normal;
  const bitmapSize = Math.round(pinImageSize * scale * pixelRatio);
  const context = getPinContext(bitmapSize);

  if (!context) {
    return null;
  }

  const pixelsPerUnit = scale * pixelRatio;
  context.translate(bitmapSize / 2, bitmapSize / 2);
  context.scale(pixelsPerUnit, pixelsPerUnit);

  drawPinBackground(context, theme, scheme[3], pixelsPerUnit);

  const emoji = id.slice(scheme[0].length);

  if (emoji) {
    drawPinEmoji(
      context,
      emoji,
      theme.glyph,
      pinRadius - context.lineWidth / 2,
      pixelsPerUnit,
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
  pixelsPerUnit: number,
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
  context.shadowBlur = 3 * pixelsPerUnit;
  context.shadowOffsetY = 1.5 * pixelsPerUnit;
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
