/**
 * Deterministic JSON serialisation.
 * Object keys are sorted lexicographically at every depth, arrays keep order,
 * undefined object values are dropped (JSON semantics), and numbers/strings use
 * JSON.stringify escaping. Same logical value => same bytes => same hash,
 * regardless of key insertion order or platform.
 */
export function canonicalStringify(value: unknown): string {
  if (value === null || typeof value !== "object") {
    const s = JSON.stringify(value);
    if (s === undefined) throw new TypeError(`cannot canonicalise ${typeof value}`);
    return s;
  }
  if (Array.isArray(value)) {
    return "[" + value.map((v) => (v === undefined ? "null" : canonicalStringify(v))).join(",") + "]";
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).filter((k) => obj[k] !== undefined).sort();
  return "{" + keys.map((k) => JSON.stringify(k) + ":" + canonicalStringify(obj[k])).join(",") + "}";
}
