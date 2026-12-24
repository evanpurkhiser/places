import {
  implementFilterEngine,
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
import {savedCompiler} from './compiler/saved.ts';
import {sourceCompiler} from './compiler/source.ts';
import {tagCompiler} from './compiler/tag.ts';
import {matchText, present} from './compiler/text.ts';
import {createContext, type Context} from './context.ts';
import {loadOverlay} from './overlays.ts';
import {match, type PlaceCompilerFor, type PlacePredicate} from './predicate.ts';
import {geographicPointResolver} from './resolver/geographic-point.ts';
import {tagNameResolver} from './resolver/tag-name.ts';
import {timeResolver} from './resolver/time.ts';
import {compilePins} from './styles.ts';

function textCompiler(column: SQLWrapper): PlaceCompilerFor<typeof nameDefinition> {
  return {
    compile: ({pattern}) => match(matchText(column, pattern.value, pattern.operator)),
    presence: () => match(present(column)),
  };
}

function joinPredicates(predicates: PlacePredicate[], separator: SQL): PlacePredicate {
  const filters = predicates.map(predicate => predicate.sql);
  return match(sql`(${sql.join(filters, separator)})`);
}

const implementation: FilterEngineImplementation<
  typeof placeFilterEngineDefinition,
  PlacePredicate,
  Context
> = {
  valueResolvers: {
    tagName: tagNameResolver,
    time: timeResolver,
    geographicPoint: geographicPointResolver,
  },
  filters: {
    id: idCompiler,
    tag: tagCompiler,
    source: sourceCompiler,
    saved: savedCompiler,
    savedBy: savedByCompiler,
    name: textCompiler(places.name),
    address: textCompiler(places.formattedAddress),
    notes: textCompiler(places.userNote),
    has: hasCompiler,
    location: locationCompiler,
    open: openCompiler,
  },
  boolean: {
    all: () => match(sql`true`),
    and: predicates => joinPredicates(predicates, sql` and `),
    or: predicates => joinPredicates(predicates, sql` or `),
    not: child => match(sql`not (${child.sql})`),
  },
};

export const placeFilterEngine = implementFilterEngine(
  placeFilterEngineDefinition,
  implementation,
);

/**
 * Checks the query through compilation without running a place search.
 * Resolvers may look up tags and named places.
 */
export async function validatePlaceQuery(query: string, context: Context): Promise<void> {
  await placeFilterEngine.execute(placeFilterEngine.prepare(query), context);
}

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
    includeMap,
  }: {
    db: Database;
    google?: GooglePlaces;
    referenceLocation?: string;
    includeMap?: boolean;
  },
) {
  const prepared = placeFilterEngine.prepare(query);

  const baseContext = createContext(db, google);
  const referencePoint = referenceLocation
    ? await placeFilterEngine.resolveValue(
        referenceLocation,
        geographicPoint,
        baseContext,
      )
    : undefined;
  const context: Context = {...baseContext, referencePoint};

  const resolved = await placeFilterEngine.resolve(prepared, context);
  const {predicate, getPredicate} = placeFilterEngine.compile(resolved);

  if (!includeMap) {
    return {predicate: predicate.sql, referencePoint, overlay: null};
  }

  const plan = {styles: prepared.attributes, getPredicate};
  const pins = compilePins(prepared.query, plan);
  const overlay = await loadOverlay(db, prepared.query, plan);

  return {predicate: predicate.sql, pins, overlay, referencePoint};
}
