import {
  areaPart,
  areaGeometry,
  areaStyle,
  type AreaStyle,
} from '@places/common/contract/area';
import type {Expression, Query} from '@places/common/search';
import {sql, type SQL} from 'drizzle-orm';

import type {Database} from '../db/index.ts';

import {selectStyle, type MapPlan} from './styles.ts';

interface Input extends Area {
  surface: SQL;
  style: AreaStyle;
}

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

function collectArea(
  node: Expression,
  plan: MapPlan & {inputs: Input[]},
  parent: AreaStyle,
  excluded: boolean,
  nested = false,
): Area | undefined {
  if (node.type === 'and' || node.type === 'or') {
    const start = plan.inputs.length;
    const children = node.children
      .map(child => collectArea(child, plan, parent, excluded, true))
      .filter(area => area !== undefined);

    if (children.length < 2) {
      return children[0];
    }

    const area = children.reduce((left, right) => combineAreas(node.type, left, right));

    // In (A AND B) OR C, A must not tint the part of C outside B.
    if (nested) {
      for (const input of plan.inputs.slice(start)) {
        input.surface =
          input.excluded === (area.excluded !== excluded)
            ? sql`ST_Intersection(${input.surface}, ${area.shape})`
            : sql`ST_Difference(${input.surface}, ${area.shape})`;
      }
    }

    return area;
  }

  const attributes = plan.styles.get(node);
  const style = attributes
    ? {...parent, ...selectStyle(attributes, areaStyle.shape)}
    : parent;

  if (node.type !== 'filter') {
    const negate = node.type === 'not';
    const area = collectArea(node.expression, plan, style, negate !== excluded, nested);

    return area && negate ? {...area, excluded: !area.excluded} : area;
  }

  const predicate = plan.getPredicate(node);

  if (predicate.type !== 'geographic' || style.overlay === false) {
    return;
  }

  const surface = sql`shapes[${plan.inputs.length + 1}::int]`;
  plan.inputs.push({shape: predicate.geometry, style, excluded, surface});
  return {shape: surface, excluded: false};
}

function sameStyle(inputs: Input[]) {
  const [first] = inputs;
  return inputs.every(
    ({style, excluded}) =>
      excluded === first.excluded &&
      style.outline === first.style.outline &&
      style.fill === first.style.fill,
  );
}

// Each final segment comes from an input edge. Match its midpoint so the
// browser can color cutouts and arcs without stroking interior seams.
function parts(inputs: Input[], excluded: boolean) {
  const surfaces = inputs.map(input => input.surface);
  const signs = inputs.map(input => sql`${input.excluded}::boolean`);
  return sql`
  select i, ST_AsGeoJSON(case
      when negative = ${excluded} then ST_CollectionExtract(ST_Intersection(mask, source), 3)
      when detached then source
    end)::jsonb as surface,
    ST_AsGeoJSON(case when detached then ST_Multi(ST_Boundary(source)) else edges end)::jsonb as edges
  from result
  cross join lateral unnest(array[${sql.join(surfaces, sql`, `)}], array[${sql.join(signs, sql`, `)}])
    with ordinality as inputs(source, negative, i)
  cross join lateral (select negative and not ${excluded} and not ST_IsEmpty(source)
    and ST_Disjoint(mask, source) as detached) as visibility
  left join (
    select owner, ST_Multi(ST_LineMerge(ST_Collect(segment.geom))) as edges
    from result
    cross join lateral ST_DumpSegments(mask) as segment
    cross join lateral (
      select idx as owner
      from unnest(shapes) with ordinality as candidates(shape, idx)
      order by ST_Boundary(shape) <-> ST_LineInterpolatePoint(segment.geom, 0.5), idx
      limit 1
    ) as nearest
    group by owner
  ) as outlines on owner = i
`;
}

export async function loadOverlay(db: Database, query: Query, plan: MapPlan) {
  const inputs: Input[] = [];
  const area = query && collectArea(query, {...plan, inputs}, {}, false);

  if (!area) {
    return null;
  }

  const shapes = inputs.map(input => input.shape);
  const layersSQL = sameStyle(inputs)
    ? sql`'[]'::jsonb`
    : sql`(select jsonb_agg(part order by i) from (${parts(inputs, area.excluded)}) part)`;

  // A shared point or edge can match a place but has no drawable surface.
  const {rows} = await db.execute(sql`
    with inputs as materialized (select array[${sql.join(shapes, sql`, `)}] as shapes),
    result as materialized (select shapes, ST_CollectionExtract(${area.shape}, 3) as mask from inputs)
    select ST_AsGeoJSON(mask)::jsonb as geometry,
      ${layersSQL} as parts
    from result
  `);
  const geometry = areaGeometry.nullable().parse(rows[0].geometry);

  if (!geometry?.coordinates.length) {
    return null;
  }

  const layers = layerShapes.parse(rows[0].parts).flatMap(({surface, edges}, i) => {
    const {style, excluded} = inputs[i];
    const fill = surface?.coordinates.length ? surface : null;
    return edges || fill ? [{style, excluded, surface: fill, edges}] : [];
  });

  return {
    geometry,
    excluded: area.excluded,
    style: layers.length ? {} : inputs[0].style,
    parts: layers,
  };
}

const layerShapes = areaPart.pick({surface: true, edges: true}).array();
