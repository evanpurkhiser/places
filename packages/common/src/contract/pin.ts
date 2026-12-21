import {z} from 'zod';

import {placeId} from './identifiers.ts';

export const mapColors = z.enum([
  'red',
  'orange',
  'gold',
  'yellow',
  'green',
  'teal',
  'blue',
  'purple',
  'pink',
  'black',
  'white',
  'gray',
]);

export type MapColorName = z.infer<typeof mapColors>;

export const pinVariants = z.enum(['normal', 'large']);

const mapColor = z.union([mapColors, z.string().regex(/^#[a-f0-9]{6}$/i)]);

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
