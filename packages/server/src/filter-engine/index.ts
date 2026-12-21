import {
  implementFilterEngine,
  type FilterCompilerFor,
  type FilterEngineImplementation,
} from '@places/common/filter-engine';
import type {name as nameDefinition} from '@places/common/filter-engine/filters/text';
import {placeFilterEngineDefinition} from '@places/common/filter-engine/places';
import {geographicPoint} from '@places/common/filter-engine/values/geographic-point';
import {sql, type SQL, type SQLWrapper} from 'drizzle-orm';

import type {Database} from '../db/index.ts';
import {places} from '../db/schema.ts';
import type {GooglePlaces} from '../services/google/index.ts';

import {hasCompiler} from './compiler/has.ts';
import {idCompiler} from './compiler/id.ts';
import {locationCompiler} from './compiler/location.ts';
import {openCompiler} from './compiler/open.ts';
import {savedByCompiler} from './compiler/saved-by.ts';
import {sourceCompiler} from './compiler/source.ts';
import {tagCompiler} from './compiler/tag.ts';
import {matchText, present} from './compiler/text.ts';
import {createContext, type Context} from './context.ts';
import {geographicPointResolver} from './resolver/geographic-point.ts';
import {tagNameResolver} from './resolver/tag-name.ts';
import {timeResolver} from './resolver/time.ts';
import {type MapPlan, validateStyles} from './styles.ts';

function textCompiler(
  column: SQLWrapper,
): FilterCompilerFor<typeof nameDefinition, SQL, Context> {
  return {
    compile: ({pattern}): SQL => matchText(column, pattern.value, pattern.operator),
    presence: (): SQL => present(column),
  };
}

const implementation = {
  valueResolvers: {
    tagName: tagNameResolver,
    time: timeResolver,
    geographicPoint: geographicPointResolver,
  },
  filters: {
    id: idCompiler,
    tag: tagCompiler,
    source: sourceCompiler,
    savedBy: savedByCompiler,
    name: textCompiler(places.name),
    address: textCompiler(places.formattedAddress),
    notes: textCompiler(places.userNote),
    has: hasCompiler,
    location: locationCompiler,
    open: openCompiler,
  },
  boolean: {
    all: () => sql`true`,
    and: predicates => sql`(${sql.join(predicates, sql` and `)})`,
    or: predicates => sql`(${sql.join(predicates, sql` or `)})`,
    not: predicate => sql`not (${predicate})`,
  },
} satisfies FilterEngineImplementation<typeof placeFilterEngineDefinition, SQL, Context>;

export const placeFilterEngine = implementFilterEngine(
  placeFilterEngineDefinition,
  implementation,
);

export async function compilePlaceQuery(
  query: string,
  options: {db: Database; google?: GooglePlaces; referenceLocation?: string},
): Promise<SQL> {
  const prepared = await preparePlaceQuery(query, options);

  return prepared.predicate;
}

export async function preparePlaceQuery(
  query: string,
  {
    db,
    google,
    referenceLocation,
    map,
  }: {
    db: Database;
    google?: GooglePlaces;
    referenceLocation?: string;
    map?: MapPlan;
  },
) {
  const prepared = placeFilterEngine.prepare(query);
  validateStyles(prepared.query, map);

  const baseContext = createContext(db, google);
  const referencePoint = referenceLocation
    ? await placeFilterEngine.resolveValue(
        referenceLocation,
        geographicPoint,
        baseContext,
      )
    : undefined;
  const context: Context = {...baseContext, referencePoint, geometries: map?.geometries};

  const resolved = await placeFilterEngine.resolve(prepared, context);

  return {
    predicate: placeFilterEngine.compile(resolved, map?.predicates),
    query: prepared.query,
    referencePoint,
  };
}
