import {z} from 'zod';

import {mapColor} from './map-color.ts';

const ring = z.array(z.tuple([z.number(), z.number()]));
const polygon = z.array(ring);

export const areaGeometry = z.discriminatedUnion('type', [
  z.object({type: z.literal('Polygon'), coordinates: polygon}),
  z.object({type: z.literal('MultiPolygon'), coordinates: z.array(polygon)}),
]);

export const areaOverlay = z.object({
  color: mapColor.optional(),
  geometry: areaGeometry,
  excluded: z.boolean(),
});

export type AreaOverlay = z.infer<typeof areaOverlay>;
