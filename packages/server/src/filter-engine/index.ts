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
import {sourceCompiler} from './compiler/source.ts';
import {tagCompiler} from './compiler/tag.ts';
import {matchText, present} from './compiler/text.ts';
import {createContext, type Context} from './context.ts';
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
    includePins,
  }: {
    db: Database;
    google?: GooglePlaces;
    referenceLocation?: string;
    includePins?: boolean;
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

  if (!includePins || !prepared.attributes.size) {
    return {predicate: predicate.sql, referencePoint};
  }

  const pins = compilePins(prepared.query, {styles: prepared.attributes, getPredicate});

  return {predicate: predicate.sql, pins, referencePoint};
}
