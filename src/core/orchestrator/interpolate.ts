// ${...} interpolation over a node scope.
//
// Ported from the source product's design-data-interpolation (D1/D3): a
// connector's payload reaches downstream nodes through a structured data
// channel, addressed either by its type shortcut (`${file.content}`) or by the
// node that produced it (`${in.data[0].name}`). Missing paths resolve to an
// empty string rather than leaving the placeholder in the prompt — a literal
// `${form.note}` reaching a model is worse than a blank.

export type InterpolationScope = {
  /** nodeId -> that node's data payload. */
  nodes?: Record<string, unknown>;
  /** Connector-type shortcut -> payload, e.g. `file`, `files`, `row`, `rows`, `form`. */
  shortcuts?: Record<string, unknown>;
};

const PLACEHOLDER = /\$\{([^{}]+)\}/g;

type Segment = { kind: 'key'; name: string } | { kind: 'index'; at: number };

/** Parse `a.b[2].c` into ordered segments; null when the path is malformed. */
export function parsePath(expression: string): Segment[] | null {
  const source = expression.trim();
  if (source.length === 0) return null;
  const segments: Segment[] = [];
  let index = 0;
  let expectKey = true;
  while (index < source.length) {
    const char = source[index] as string;
    if (expectKey) {
      let end = index;
      while (end < source.length && /[^.[\]]/.test(source[end] as string)) end += 1;
      if (end === index) return null;
      segments.push({ kind: 'key', name: source.slice(index, end) });
      index = end;
      expectKey = false;
      continue;
    }
    if (char === '.') {
      index += 1;
      if (index >= source.length) return null;
      expectKey = true;
      continue;
    }
    if (char === '[') {
      const close = source.indexOf(']', index);
      if (close < 0) return null;
      const raw = source.slice(index + 1, close).trim();
      if (!/^\d+$/.test(raw)) return null;
      segments.push({ kind: 'index', at: Number(raw) });
      index = close + 1;
      continue;
    }
    return null;
  }
  return segments.length > 0 ? segments : null;
}

function read(value: unknown, segment: Segment): unknown {
  if (value === null || value === undefined) return undefined;
  if (segment.kind === 'index') {
    return Array.isArray(value) ? (value[segment.at] as unknown) : undefined;
  }
  if (typeof value !== 'object') return undefined;
  return (value as Record<string, unknown>)[segment.name];
}

/** Render a resolved value the way a prompt needs it. */
function render(value: unknown): string {
  if (value === undefined || value === null) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') {
    return String(value);
  }
  return JSON.stringify(value);
}

/**
 * Resolve one expression against the scope. The first segment is looked up in
 * `shortcuts` first, so a connector type name wins over a node id of the same
 * spelling; falling through to `nodes` keeps `in.data[...]` reachable.
 */
export function lookupPath(expression: string, scope: InterpolationScope): string {
  const segments = parsePath(expression);
  if (segments === null) return '';
  const head = segments[0] as Segment;
  if (head.kind !== 'key') return '';
  const root = scope.shortcuts?.[head.name] ?? scope.nodes?.[head.name];
  if (root === undefined) return '';
  let value: unknown = root;
  for (const segment of segments.slice(1)) {
    value = read(value, segment);
    if (value === undefined) return '';
  }
  return render(value);
}

export function interpolate(text: string, scope: InterpolationScope): string {
  return text.replace(PLACEHOLDER, (_match, expression: string) => lookupPath(expression, scope));
}

/**
 * Interpolate every string inside a params object. Keys are left alone: a
 * `${...}` in a key is a shape bug in the caller's spec, not a value to fill.
 */
export function interpolateDeep(value: unknown, scope: InterpolationScope): unknown {
  if (typeof value === 'string') return interpolate(value, scope);
  if (Array.isArray(value)) return value.map(entry => interpolateDeep(entry, scope));
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      out[key] = interpolateDeep(entry, scope);
    }
    return out;
  }
  return value;
}
