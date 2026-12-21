import {z} from 'zod';

import {mapColor} from './map-color.ts';

export const areaStyle = z.object({
  outline: mapColor.optional(),
  fill: mapColor.optional(),
  overlay: z.boolean().optional(),
});

export type AreaStyle = z.infer<typeof areaStyle>;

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
  style: areaStyle,
  excluded: z.boolean(),
  surface: areaGeometry.nullable(),
  edges: areaEdges.nullable(),
});

export const areaOverlay = z.object({
  style: areaStyle,
  parts: z.array(areaPart),
  geometry: areaGeometry,
  excluded: z.boolean(),
});

export type AreaOverlay = z.infer<typeof areaOverlay>;
