import {z} from 'zod';

import {mapColor} from './map-color.ts';

const ring = z.array(z.tuple([z.number(), z.number()]));
const polygon = z.array(ring);

export const areaGeometry = z.discriminatedUnion('type', [
  z.object({type: z.literal('Polygon'), coordinates: polygon}),
  z.object({type: z.literal('MultiPolygon'), coordinates: z.array(polygon)}),
]);

const areaEdges = z.object({
  type: z.literal('MultiLineString'),
  coordinates: z.array(ring),
});

export const areaPart = z.object({
  color: mapColor.optional(),
  excluded: z.boolean(),
  surface: areaGeometry.nullable(),
  edges: areaEdges.nullable(),
});

export const areaOverlay = z.object({
  color: mapColor.optional(),
  parts: z.array(areaPart),
  geometry: areaGeometry,
  excluded: z.boolean(),
});

export type AreaOverlay = z.infer<typeof areaOverlay>;
