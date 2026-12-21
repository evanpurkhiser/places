import {areaGeometry, type AreaStyle} from '@places/common/contract/place';
import type {Expression, Query} from '@places/common/search';
import {sql, type SQL} from 'drizzle-orm';

import type {Database} from '../db/index.ts';

import type {MapPlan} from './styles.ts';

function collectAreas(
  node: Expression,
  plan: MapPlan,
  parent: AreaStyle,
): Array<{shape: SQL; outline: string; fill: string}> {
  const style = {...parent, ...plan.styles.get(node)?.area};

  if ('children' in node) {
    return node.children.flatMap(child => collectAreas(child, plan, style));
  }

  if ('expression' in node) {
    return collectAreas(node.expression, plan, style);
  }

  const predicate = plan.predicates.get(node);
  const shape = predicate && plan.geometries.get(predicate);

  if (!shape || style.overlay === false) {
    return [];
  }

  const outline = style.outline ?? 'teal';
  return [{shape, outline, fill: style.fill ?? outline}];
}

export async function loadOverlays(db: Database, query: Query, plan: MapPlan) {
  if (!query || !plan.geometries.size) {
    return [];
  }

  const areas = collectAreas(query, plan, {});
  if (!areas.length) {
    return [];
  }

  const shapes = areas.map(({shape}) => sql`ST_AsGeoJSON(${shape})::jsonb`);
  const {rows} = await db.execute(
    sql`select array[${sql.join(shapes, sql`, `)}] as shapes`,
  );
  const geometries = areaGeometry.nullable().array().parse(rows[0]?.shapes);
  return areas.flatMap(({outline, fill}, i) => {
    const geometry = geometries[i];
    return geometry ? [{outline, fill, geometry}] : [];
  });
}
