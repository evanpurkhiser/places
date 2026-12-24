import {sql, type SQL} from 'drizzle-orm';

import type {location as locationDefinition} from '@places/common/filter-engine/filters/location';
import type {GeographicPredicate} from '@places/common/filter-engine/values/geographic-predicate';

import {places} from '../../db/schema.ts';
import {geographyPoint} from '../geography.ts';
import {geoMatch, type PlaceCompilerFor} from '../predicate.ts';

function createSector(center: SQL, heading: SQL, range: SQL, spread: number): SQL {
  return sql`(
    select ST_MakePolygon(ST_MakeLine(
      ARRAY[center::geometry] || ARRAY(
        select ST_Project(center, range, heading - radians(${spread}) / 2 + radians(${spread}) * step / steps)::geometry
        from generate_series(0, steps) as arc(step)
        order by step
      ) || ARRAY[center::geometry]
    ))::geography
    from (
      select *, greatest(1, ceil(radians(${spread}) / least(radians(1), 2 * acos(greatest(-1, 1 - 0.5 / range)))))::integer as steps
      from (select ${center} as center, ${heading} as heading, ${range} as range) as parameters
    ) as sector
  )`;
}

function distanceMatch(shape: SQL, distance: SQL) {
  return geoMatch(
    sql`ST_DWithin(${places.coordinates}, ${shape}, ${distance})`,
    sql`ST_Buffer(${shape}, ${distance}, 32)::geometry`,
  );
}

function compileGeographicPredicate(predicate: GeographicPredicate) {
  if (predicate.kind === 'radius') {
    return distanceMatch(geographyPoint(predicate.origin), sql`${predicate.distance}`);
  }

  if (predicate.kind === 'rect') {
    const {longitude: west, latitude: north} = predicate.topLeft;
    const {longitude: east, latitude: south} = predicate.bottomRight;
    const longitude = sql`ST_X(${places.coordinates}::geometry)`;
    const latitude = sql`ST_Y(${places.coordinates}::geometry)`;
    const longitudeRange =
      west > east
        ? sql`(${longitude} >= ${west} or ${longitude} <= ${east})`
        : sql`${longitude} between ${west} and ${east}`;

    const match = sql`(${latitude} between ${south} and ${north} and ${longitudeRange})`;
    const box = (left: number, right: number) =>
      sql`ST_MakeEnvelope(${left},${south},${right},${north},4326)`;

    return geoMatch(
      match,
      west > east
        ? sql`ST_Collect(${box(west, 180)},${box(-180, east)})`
        : box(west, east),
    );
  }

  const center = geographyPoint(predicate.origin);
  const {range, heading} = (() => {
    if ('towards' in predicate) {
      const target = geographyPoint(predicate.towards);
      return {
        range:
          predicate.range === undefined
            ? sql`ST_Distance(${center}, ${target})`
            : sql`${predicate.range}::double precision`,
        heading: sql`ST_Azimuth(${center}, ${target})`,
      };
    }

    return {
      range: sql`${predicate.range}::double precision`,
      heading: sql`radians(${predicate.bearing})`,
    };
  })();

  if (predicate.spread === 360) {
    return distanceMatch(center, sql`${range} + ${predicate.buffer}::float8`);
  }

  const sector = createSector(center, heading, range, predicate.spread);

  return distanceMatch(sector, sql`${predicate.buffer}`);
}

export const locationCompiler = {
  compile: ({condition}) => compileGeographicPredicate(condition.value),
} satisfies PlaceCompilerFor<typeof locationDefinition>;
