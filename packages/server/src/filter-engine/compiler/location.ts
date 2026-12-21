import type {FilterCompilerFor} from '@places/common/filter-engine';
import type {location as locationDefinition} from '@places/common/filter-engine/filters/location';
import type {GeographicPredicate} from '@places/common/filter-engine/values/geographic-predicate';
import {sql, type SQL} from 'drizzle-orm';

import {places} from '../../db/schema.ts';
import type {Context} from '../context.ts';
import {geographyPoint} from '../geography.ts';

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

function distanceMatch(shape: SQL, distance: SQL, geometries?: Map<SQL, SQL>) {
  const match = sql`ST_DWithin(${places.coordinates}, ${shape}, ${distance})`;
  geometries?.set(match, sql`ST_Buffer(${shape}, ${distance}, 32)::geometry`);

  return match;
}

function compileGeographicPredicate(
  predicate: GeographicPredicate,
  geometries?: Map<SQL, SQL>,
): SQL {
  if (predicate.kind === 'radius') {
    return distanceMatch(
      geographyPoint(predicate.origin),
      sql`${predicate.distance}`,
      geometries,
    );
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
    geometries?.set(
      match,
      west > east
        ? sql`ST_Collect(${box(west, 180)},${box(-180, east)})`
        : box(west, east),
    );
    return match;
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
    return distanceMatch(center, sql`${range} + ${predicate.buffer}::float8`, geometries);
  }

  const sector = createSector(center, heading, range, predicate.spread);

  return distanceMatch(sector, sql`${predicate.buffer}`, geometries);
}

export const locationCompiler = {
  compile: ({condition}, context) =>
    compileGeographicPredicate(condition.value, context.geometries),
} satisfies FilterCompilerFor<typeof locationDefinition, SQL, Context>;
