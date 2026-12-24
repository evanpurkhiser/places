import {z} from 'zod';

import {placeId} from './identifiers.ts';
import {mapColor} from './map-color.ts';

export const pinVariants = z.enum(['normal', 'large', 'focused']);

export const placeStyle = z.object({
  color: mapColor.optional(),
  icon: z
    .string()
    .max(32)
    .regex(/^\p{RGI_Emoji}$/v)
    .optional(),
  variant: pinVariants.optional(),
  opacity: z.number().min(0).max(1).optional(),
});

export type PlaceStyle = z.infer<typeof placeStyle>;

export const placeAnnotation = z.object({
  ids: z.array(placeId),
  style: placeStyle,
});

export type PlaceAnnotation = z.infer<typeof placeAnnotation>;
