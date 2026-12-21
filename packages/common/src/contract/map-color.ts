import {z} from 'zod';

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

export const mapColor = z.union([mapColors, z.string().regex(/^#[a-f0-9]{6}$/i)]);
