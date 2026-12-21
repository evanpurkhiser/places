import {
  areaStyle,
  type AreaStyle,
  pinStyle,
  type PinStyle,
} from '@places/common/contract/place';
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

interface Style {
  pin?: PinStyle;
  area?: AreaStyle;
}

function attributeValue(name: string, value: string) {
  if (name === 'opacity' && /^(?:\d+\.?\d*|\.\d+)$/.test(value)) {
    return Number(value);
  }

  if (name === 'overlay' && (value === 'true' || value === 'false')) {
    return value === 'true';
  }

  return value;
}

function parseStyle(attributes: Attribute[], hasArea: boolean) {
  const style: Style = {};

  for (const attribute of attributes) {
    const {
      name,
      value: {value},
    } = attribute;

    const isArea = hasArea && Object.hasOwn(areaStyle.shape, name);
    const schema = isArea ? areaStyle : pinStyle;

    if (!Object.hasOwn(schema.shape, name)) {
      invalid(attribute, `Unknown map attribute: ${name}`);
    }

    const target = isArea ? 'area' : 'pin';
    const values = (style[target] ??= {});

    if (Object.hasOwn(values, name)) {
      invalid(attribute, `Duplicate attribute: ${name}`);
    }

    const parsed = schema.safeParse({[name]: attributeValue(name, value)});

    if (!parsed.success) {
      invalid(attribute, `Invalid ${name}: ${value}`);
    }

    Object.assign(values, parsed.data);
  }

  return style;
}

export class MapPlan {
  readonly styles = new Map<Expression, Style>();
  readonly geometries = new Map<SQL, SQL>();
  readonly predicates = new Map<Expression, SQL>();
}

export function validateStyles(query: Query, plan?: MapPlan) {
  function visit(node: Expression): boolean {
    if ('children' in node) {
      // Validate every branch even after finding a location filter.
      return node.children.map(visit).includes(true);
    }

    const hasArea =
      'expression' in node ? visit(node.expression) : node.key === 'location';

    if (node.attributes) {
      const style = parseStyle(node.attributes, hasArea);
      plan?.styles.set(node, style);
    }

    return hasArea;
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

  const defaults = plan.styles.get(node)?.pin;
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
