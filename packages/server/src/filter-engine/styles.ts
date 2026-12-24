import {
  placeStyle,
  type PlaceAnnotation,
  type PlaceStyle,
} from '@places/common/contract/place-style';
import type {Expression, Query} from '@places/common/search';
import {sql, type SQL} from 'drizzle-orm';

import type {PlacePredicate} from './predicate.ts';

function selectStyle<T extends object, K extends keyof T>(
  attributes: T,
  shape: Record<K, unknown>,
) {
  const selected: Partial<Pick<T, K>> = {};

  for (const key in shape) {
    if (Object.hasOwn(attributes, key)) {
      selected[key] = attributes[key];
    }
  }

  return selected;
}

export interface MapPlan {
  styles: ReadonlyMap<Expression, PlaceStyle & {overlay?: boolean | string}>;
  getPredicate(expression: Expression): PlacePredicate;
}

/**
 * Compile the place style for each matching row as a JSONB expression in SELECT.
 * Walk the original query tree so each style can reuse the predicate compiled
 * for its branch.
 *
 * Each fragment assumes its node matched. WHERE guarantees this at the root.
 * A matching AND guarantees every child matched. For OR, guard each styled
 * branch with its own CASE so every matching branch contributes. A branch
 * that misses contributes an empty object. A negation contributes
 * its own style. Its operand failed to match, so traversal stops there.
 *
 * PostgreSQL's JSONB || keeps the rightmost value for each key. Group defaults
 * come first, followed by child styles in query order. For example, given
 *
 *   (tag[cafe]{color:red} OR tag[bakery]{color:blue}){opacity:0.5}
 *
 * a place matching both tags gets a blue pin and inherits the group's opacity.
 *
 * Return undefined when the subtree cannot contribute a place style, so the
 * caller can omit the fragment entirely.
 */
export function compilePlaceStyle(
  node: Query,
  plan: MapPlan,
): SQL<PlaceStyle> | undefined {
  if (!node) {
    return;
  }

  const attributes = plan.styles.get(node);
  const defaults = attributes && selectStyle(attributes, placeStyle.shape);
  const parts: SQL[] =
    defaults && Object.keys(defaults).length
      ? [sql`${JSON.stringify(defaults)}::jsonb`]
      : [];

  if (node.type === 'group') {
    const child = compilePlaceStyle(node.expression, plan);

    if (child) {
      parts.push(child);
    }
  }

  if (node.type === 'and' || node.type === 'or') {
    for (const child of node.children) {
      const style = compilePlaceStyle(child, plan);

      if (!style) {
        continue;
      }

      parts.push(
        node.type === 'and'
          ? style
          : sql`(case when ${plan.getPredicate(child).sql} then ${style} else '{}'::jsonb end)`,
      );
    }
  }

  return parts.length ? sql<PlaceStyle>`(${sql.join(parts, sql` || `)})` : undefined;
}

export function groupPlaceAnnotations(
  rows: Array<{id: string; style?: PlaceStyle}>,
): PlaceAnnotation[] {
  const groups = new Map<string, PlaceAnnotation>();

  for (const {id, style} of rows) {
    if (!style || !Object.keys(style).length) {
      continue;
    }

    // PostgreSQL returns the resolved jsonb keys in a consistent order.
    const key = JSON.stringify(style);
    const group = groups.get(key);

    if (group) {
      group.ids.push(id);
    } else {
      groups.set(key, {ids: [id], style});
    }
  }

  return [...groups.values()];
}
