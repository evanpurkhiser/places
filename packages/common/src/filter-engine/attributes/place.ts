import {z} from 'zod';

import {placeStyle, pinVariants} from '../../contract/annotation.ts';
import {mapColor, mapColors} from '../../contract/map-color.ts';
import {unsignedDecimal} from '../values/helpers/decimal.ts';

import {defineAttribute} from './attribute.ts';

const color = defineAttribute({
  appliesTo: 'place',
  schema: mapColor,
  namedValues: mapColors.options,
  description:
    'Set the map pin color and the bar below the list icon using a named color or #RRGGBB.',
  examples: [
    {query: 'tag[type.cafe]{color:red}', description: 'Color cafe pins red.'},
    {
      query: '(tag[type.cafe] OR tag[type.bakery]){color:blue}',
      description: 'Style a group of cafes and bakeries.',
    },
  ],
});

const icon = defineAttribute({
  appliesTo: 'place',
  schema: placeStyle.shape.icon.unwrap(),
  description: 'Override the pin icon with one emoji.',
  examples: [
    {
      query:
        'id["10000000-0000-4000-8000-000000000001"]{icon:⭐, color:gold, variant:large} OR (tag[type.restaurant] open[@now])',
      description: 'Show a landmark alongside open restaurants.',
    },
  ],
});

const variant = defineAttribute({
  appliesTo: 'place',
  schema: placeStyle.shape.variant.unwrap(),
  allowedValues: pinVariants.options,
  description: 'Choose a pin variant. Defaults to normal.',
  examples: [{query: 'tag[favorite]{variant:large}'}],
});

const opacity = defineAttribute({
  appliesTo: 'place',
  schema: z
    .string()
    .regex(new RegExp(`^${unsignedDecimal}$`))
    .transform(Number)
    .pipe(placeStyle.shape.opacity.unwrap()),
  description:
    'Set the opacity of the map pin, list icon, and color bar from 0 (transparent) to 1 (opaque).',
  examples: [
    {
      query:
        'location[radius(@ref, 1mi)] (tag[type.restaurant]{opacity:0.3} OR tag[type.cafe]{color:red, opacity:1})',
      description: 'Emphasize cafes within a mile of the reference point.',
    },
  ],
});

export const placeAttributes = {color, icon, variant, opacity};
