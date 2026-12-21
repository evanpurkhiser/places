import {areaGeometry} from '@places/common/contract/area';
import type {Expression, Query} from '@places/common/search';
import {sql, type SQL} from 'drizzle-orm';

import type {Database} from '../db/index.ts';

import type {MapPlan} from './styles.ts';

interface Area {
  shape: SQL;
  excluded: boolean;
}

// Keep complements as exclusions so an unbounded result needs no world polygon.
function combineAreas(operator: 'and' | 'or', left: Area, right: Area): Area {
  if (left.excluded !== right.excluded) {
    const [negative, positive] = left.excluded ? [left, right] : [right, left];

    // A AND !B is A minus B. A OR !B is the complement of B minus A.
    return operator === 'and'
      ? {...positive, shape: sql`ST_Difference(${positive.shape}, ${negative.shape})`}
      : {...negative, shape: sql`ST_Difference(${negative.shape}, ${positive.shape})`};
  }

  // De Morgan's law swaps union and intersection for two exclusions.
  const intersect = left.excluded ? operator === 'or' : operator === 'and';
  const shape = intersect
    ? sql`ST_Intersection(${left.shape}, ${right.shape})`
    : sql`ST_Union(${left.shape}, ${right.shape})`;

  return {...left, shape};
}

function collectArea(node: Expression, plan: MapPlan): Area | undefined {
  if (node.type === 'and' || node.type === 'or') {
    const children = node.children
      .map(child => collectArea(child, plan))
      .filter(area => area !== undefined);
    return children.length
      ? children.reduce((left, right) => combineAreas(node.type, left, right))
      : undefined;
  }

  if (node.type === 'not' || node.type === 'group') {
    const area = collectArea(node.expression, plan);
    return area && node.type === 'not' ? {...area, excluded: !area.excluded} : area;
  }

  const predicate = plan.getPredicate(node);
  return predicate.type === 'geographic'
    ? {shape: predicate.geometry, excluded: false}
    : undefined;
}

export async function loadOverlay(db: Database, query: Query, plan: MapPlan) {
  const area = query && collectArea(query, plan);

  if (!area) {
    return null;
  }

  // A shared point or edge can match a place but has no drawable surface.
  const {rows} = await db.execute(sql`
    select ST_AsGeoJSON(ST_CollectionExtract(${area.shape}, 3))::jsonb as geometry
  `);
  const geometry = areaGeometry.nullable().parse(rows[0].geometry);

  return geometry?.coordinates.length ? {geometry, excluded: area.excluded} : null;
}
