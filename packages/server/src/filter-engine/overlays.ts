import {sql, type SQL} from 'drizzle-orm';

import {areaPart, areaGeometry} from '@places/common/contract/area';
import type {Expression, Query} from '@places/common/search';

import type {Database} from '../db/index.ts';

import type {MapPlan} from './styles.ts';

interface Input {
  excluded: boolean;
  surface: SQL;
  color?: string;
}

interface Overlay {
  area: Area;
  inputs: Input[];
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

// In (A AND B) OR C, A can only tint the region shared with B.
function clip(input: Input, area: Area): Input {
  const surface =
    input.excluded === area.excluded
      ? sql`ST_Intersection(${input.surface}, ${area.shape})`
      : sql`ST_Difference(${input.surface}, ${area.shape})`;
  return {...input, surface};
}

const opposite = {and: 'or', or: 'and'} as const;

function collectArea(
  node: Expression,
  plan: MapPlan & {shapes: SQL[]},
  parent?: boolean | string,
  excluded = false,
  nested = false,
): Overlay | undefined {
  if (node.type === 'and' || node.type === 'or') {
    const children = node.children
      .map(child => collectArea(child, plan, parent, excluded, true))
      .filter(area => area !== undefined);

    if (children.length < 2) {
      return children[0];
    }

    // Push negation down to each filter, e.g. !(A AND B) becomes !A OR !B.
    const operator = excluded ? opposite[node.type] : node.type;
    const area = children
      .map(child => child.area)
      .reduce((left, right) => combineAreas(operator, left, right));

    const inputs = children.flatMap(child => child.inputs);
    return {area, inputs: nested ? inputs.map(input => clip(input, area)) : inputs};
  }

  const overlay = plan.styles.get(node)?.overlay ?? parent;

  if (node.type !== 'filter') {
    const childExcluded = node.type === 'not' ? !excluded : excluded;
    return collectArea(node.expression, plan, overlay, childExcluded, nested);
  }

  const predicate = plan.getPredicate(node);

  if (predicate.type !== 'geographic' || overlay === false) {
    return;
  }

  const index = plan.shapes.push(predicate.geometry);
  const shape = sql`shapes[${index}::int]`;
  const color = overlay === true ? undefined : overlay;
  return {area: {shape, excluded}, inputs: [{surface: shape, color, excluded}]};
}

function sameStyle(inputs: Input[]) {
  const [first] = inputs;
  return inputs.every(
    ({color, excluded}) => excluded === first.excluded && color === first.color,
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
  const shapes: SQL[] = [];
  const overlay = query && collectArea(query, {...plan, shapes});

  if (!overlay) {
    return null;
  }

  const {area, inputs} = overlay;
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
    const {color, excluded} = inputs[i];
    const fill = surface?.coordinates.length ? surface : null;
    return edges || fill ? [{color, excluded, surface: fill, edges}] : [];
  });

  return {
    geometry,
    excluded: area.excluded,
    color: layers.length ? undefined : inputs[0].color,
    parts: layers,
  };
}

const layerShapes = areaPart.pick({surface: true, edges: true}).array();
