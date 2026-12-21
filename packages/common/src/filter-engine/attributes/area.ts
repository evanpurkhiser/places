import {z} from 'zod';

import {mapColor, mapColors} from '../../contract/map-color.ts';
import type {Expression} from '../../search/types.ts';

import {defineAttribute} from './attribute.ts';

const overlaySchema = z.enum(['true', 'false']).transform(value => value === 'true');

function hasLocation(node: Expression): boolean {
  if (node.type === 'and' || node.type === 'or') {
    return node.children.some(hasLocation);
  }

  return node.type === 'not' || node.type === 'group'
    ? hasLocation(node.expression)
    : node.key === 'location';
}

const outline = defineAttribute({
  appliesTo: 'area',
  schema: mapColor,
  namedValues: mapColors.options,
  supports: hasLocation,
  description:
    'Set the dashed location boundary using the same colors as pins. Defaults to teal for included areas and red for exclusions.',
  examples: [
    {
      query: 'location[radius(@ref, 1mi)]{outline:blue} !location[radius(@ref, 500m)]',
      description: 'Draw a blue search ring with a red inner cutout.',
    },
  ],
});

const fill = defineAttribute({
  appliesTo: 'area',
  schema: mapColor,
  namedValues: mapColors.options,
  supports: hasLocation,
  description: 'Set the translucent location fill. Defaults to the outline color.',
  examples: [
    {query: '(location[radius(@ref, 1mi)] tag[type.cafe]){fill:pink, color:gold}'},
  ],
});

const overlay = defineAttribute({
  appliesTo: 'area',
  schema: overlaySchema,
  allowedValues: overlaySchema.in.options,
  supports: hasLocation,
  description:
    'Set false to hide a location area while filtering places. Defaults to true.',
  examples: [{query: 'location[radius(@ref, 1mi)]{overlay:false}'}],
});

export const areaAttributes = {outline, fill, overlay};
