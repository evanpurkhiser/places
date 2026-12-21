import {InvalidValueError} from '@places/common/filter-engine';
import type {has as hasDefinition} from '@places/common/filter-engine/filters/has';

import type {Context} from '../context.ts';
import type {PlaceCompilerFor} from '../predicate.ts';

export const hasCompiler = {
  compile: ({property}, context: Context, presence) => {
    const compilePresence = presence.get(property.value);

    if (!compilePresence) {
      throw new InvalidValueError(`Presence is not supported for ${property.value}`);
    }

    return compilePresence(context);
  },
} satisfies PlaceCompilerFor<typeof hasDefinition>;
