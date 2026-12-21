import {pinStyle, type PinStyle} from '@places/common/contract/place';
import {
  SearchError,
  type Expression,
  type Query,
  type Attribute,
} from '@places/common/search';
import {sql, type SQL} from 'drizzle-orm';

function invalid(attribute: Attribute, message: string): never {
  throw new SearchError([{code: 'invalid_value', message, location: attribute.location}]);
}

function parseStyle(attributes: Attribute[]) {
  const style: PinStyle = {};

  for (const attribute of attributes) {
    const {
      name,
      value: {value},
    } = attribute;

    if (!Object.hasOwn(pinStyle.shape, name)) {
      invalid(attribute, `Unknown map attribute: ${name}`);
    }

    if (Object.hasOwn(style, name)) {
      invalid(attribute, `Duplicate attribute: ${name}`);
    }

    const parsed = pinStyle.safeParse({
      [name]:
        name === 'opacity' && /^(?:\d+\.?\d*|\.\d+)$/.test(value) ? Number(value) : value,
    });

    if (!parsed.success) {
      invalid(attribute, `Invalid ${name}: ${value}`);
    }

    Object.assign(style, parsed.data);
  }

  return style;
}

export class MapPlan {
  readonly styles = new Map<Expression, PinStyle>();
  readonly predicates = new Map<Expression, SQL>();
}

export function validateStyles(query: Query, plan?: MapPlan) {
  function visit(node: Expression) {
    if ('children' in node) {
      node.children.forEach(visit);
      return;
    }

    if (node.attributes) {
      const style = parseStyle(node.attributes);
      plan?.styles.set(node, style);
    }

    if ('expression' in node) {
      visit(node.expression);
    }
  }

  if (query) {
    visit(query);
  }
}

// Each fragment assumes its expression matched. Only OR needs to test individual branches.
export function compilePins(node: Query, plan: MapPlan): SQL<PinStyle> | undefined {
  if (!node || !plan.styles.size || node.type === 'not') {
    return;
  }

  const defaults = plan.styles.get(node);
  const parts: SQL[] = defaults ? [sql`${JSON.stringify(defaults)}::jsonb`] : [];

  if (node.type === 'group') {
    const child = compilePins(node.expression, plan);

    if (child) {
      parts.push(child);
    }
  }

  if ('children' in node) {
    for (const child of node.children) {
      const style = compilePins(child, plan);

      if (!style) {
        continue;
      }

      parts.push(
        node.type === 'and'
          ? style
          : sql`(case when ${plan.predicates.get(child)} then ${style} else '{}'::jsonb end)`,
      );
    }
  }

  return parts.length ? sql<PinStyle>`(${sql.join(parts, sql` || `)})` : undefined;
}
