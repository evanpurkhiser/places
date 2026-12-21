import {z} from 'zod';

import {mapColor, mapColors} from '../../contract/map-color.ts';
import type {Expression} from '../../search/types.ts';

import {defineAttribute} from './attribute.ts';

const visibility = z.enum(['true', 'false']);

function hasLocation(node: Expression): boolean {
  if (node.type === 'and' || node.type === 'or') {
    return node.children.some(hasLocation);
  }

  return node.type === 'not' || node.type === 'group'
    ? hasLocation(node.expression)
    : node.key === 'location';
}

const overlay = defineAttribute({
  appliesTo: 'area',
  schema: z.union([visibility.transform(value => value === 'true'), mapColor]),
  namedValues: [...visibility.options, ...mapColors.options],
  supports: hasLocation,
  description:
    'Set the area color using a named color or #RRGGBB. Use true for the default color or false to hide the area while filtering places.',
  examples: [
    {
      query: 'location[radius(@ref, 1mi)]{overlay:blue} !location[radius(@ref, 500m)]',
      description: 'Draw a blue search ring with a red inner cutout.',
    },
    {query: '(location[radius(@ref, 1mi)] tag[type.cafe]){overlay:purple, color:gold}'},
    {query: 'location[radius(@ref, 1mi)]{overlay:false}'},
  ],
});

export const areaAttributes = {overlay};
