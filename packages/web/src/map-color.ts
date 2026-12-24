import type {MapColorName} from '@places/common/contract/map-color';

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
