/**
 * Render an `unknown` value as text without Object's default `[object Object]`
 * stringification. Primitives keep their `String(value)` form; structured
 * values are serialized as JSON, falling back to the internal tag when the
 * value cannot be serialized (for example a cycle or a BigInt).
 */
export function unknownText(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') {
    return String(value);
  }
  if (typeof value === 'symbol') return value.description ?? 'Symbol()';
  if (typeof value === 'function') return '[function]';
  if (value === null) return 'null';
  if (value === undefined) return 'undefined';
  try {
    const json = JSON.stringify(value);
    if (json !== undefined) return json;
  } catch {
    // Cyclic structures and BigInt-bearing values fall through to the tag.
  }
  return Object.prototype.toString.call(value);
}
