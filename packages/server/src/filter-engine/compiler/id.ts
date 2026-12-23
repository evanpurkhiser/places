import {eq} from 'drizzle-orm';

import type {id as idDefinition} from '@places/common/filter-engine/filters/id';

import {places} from '../../db/schema.ts';
import {match, type PlaceCompilerFor} from '../predicate.ts';

export const idCompiler = {
  compile: ({id}) => match(eq(places.id, id.value)),
} satisfies PlaceCompilerFor<typeof idDefinition>;
