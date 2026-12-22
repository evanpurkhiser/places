import {z} from 'zod';

import {placeId} from './identifiers.ts';
import {mapColor} from './map-color.ts';

export const pinVariants = z.enum(['normal', 'large', 'focused']);

export const pinStyle = z.object({
  color: mapColor.optional(),
  icon: z
    .string()
    .max(32)
    .regex(/^\p{RGI_Emoji}$/v)
    .optional(),
  variant: pinVariants.optional(),
  opacity: z.number().min(0).max(1).optional(),
});

export type PinStyle = z.infer<typeof pinStyle>;

export const pinAnnotation = z.object({
  ids: z.array(placeId),
  style: pinStyle,
});

export type PinAnnotation = z.infer<typeof pinAnnotation>;
