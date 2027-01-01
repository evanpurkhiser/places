import {z} from 'zod';

export const layerName = z.enum(['transit']);
export type Layer = z.infer<typeof layerName>;

export const layerZoom: Record<Layer, number> = {transit: 12};

export function tilePath(layer: Layer, x: number | string, y: number | string) {
  return `/api/layers/${layer}/${layerZoom[layer]}/${x}/${y}`;
}
