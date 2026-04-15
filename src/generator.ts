/**
 * Pure schema-to-example generator.
 *
 * Takes an OpenAPI schema object and produces a JSON value. It is intentionally
 * small: recursive walk, no classes, no streaming. Seeded RNG is passed in from
 * outside so the function stays pure and deterministic.
 */

export interface Schema {
  type?: string | string[];
  format?: string;
  example?: unknown;
  examples?: unknown[] | Record<string, { value?: unknown }>;
  enum?: unknown[];
  properties?: Record<string, Schema>;
  required?: string[];
  items?: Schema;
  additionalProperties?: Schema | boolean;
  minLength?: number;
  maxLength?: number;
  minimum?: number;
  maximum?: number;
  minItems?: number;
  maxItems?: number;
  default?: unknown;
  oneOf?: Schema[];
  anyOf?: Schema[];
  allOf?: Schema[];
  // Allow carrying along extra fields without TS pain.
  [k: string]: unknown;
}

export interface GeneratorOptions {
  realistic?: boolean;
  dynamic?: boolean;
  rng?: () => number;
}

/**
 * Mulberry32 — tiny deterministic PRNG. Good enough for mock data.
 * Same seed → same sequence, so --seed works end-to-end.
 */
export function makeRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pickType(schema: Schema): string | undefined {
  if (Array.isArray(schema.type)) {
    // pick the first non-null type — nullable unions are common
    for (const t of schema.type) if (t !== 'null') return t;
    return schema.type[0];
  }
  return schema.type;
}

function genString(schema: Schema, opts: GeneratorOptions): string {
  const fmt = schema.format;
  const rng = opts.rng ?? Math.random;

  if (opts.realistic) {
    if (fmt === 'email') return 'user@example.com';
    if (fmt === 'uuid') return randomUuid(rng);
    if (fmt === 'date') return new Date().toISOString().slice(0, 10);
    if (fmt === 'date-time') return new Date().toISOString();
    if (fmt === 'uri' || fmt === 'url') return 'https://example.com';
    if (fmt === 'hostname') return 'example.com';
    if (fmt === 'ipv4') return '192.0.2.1';
    if (fmt === 'ipv6') return '2001:db8::1';
    if (fmt === 'byte') return 'ZXhhbXBsZQ==';
    if (fmt === 'password') return 'p4ssw0rd';
  } else {
    // non-realistic still honors a handful of formats so consumers
    // don't choke on obviously wrong types.
    if (fmt === 'date') return '2024-01-01';
    if (fmt === 'date-time') return '2024-01-01T00:00:00Z';
    if (fmt === 'uuid') return '00000000-0000-0000-0000-000000000000';
    if (fmt === 'email') return 'user@example.com';
  }

  const base = 'string';
  let out = base;
  const min = schema.minLength ?? 0;
  const max = schema.maxLength ?? Number.POSITIVE_INFINITY;
  if (out.length < min) out = out.padEnd(min, 'x');
  if (out.length > max) out = out.slice(0, max);
  return out;
}

function randomUuid(rng: () => number): string {
  // Generate a v4-shaped UUID using the seeded RNG so --seed is honored.
  const bytes = new Uint8Array(16);
  for (let i = 0; i < 16; i++) bytes[i] = Math.floor(rng() * 256);
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function genNumber(schema: Schema, opts: GeneratorOptions): number {
  const isInt = pickType(schema) === 'integer';
  const rng = opts.rng ?? Math.random;
  const min = schema.minimum ?? 0;
  const max = schema.maximum ?? (isInt ? 100 : 1);
  if (opts.dynamic) {
    const v = min + rng() * (max - min);
    return isInt ? Math.floor(v) : Number(v.toFixed(2));
  }
  // Stable defaults: 42 for int, 0 for float, clamped to range.
  const base = isInt ? 42 : 0;
  if (base < min) return min;
  if (base > max) return max;
  return base;
}

/**
 * Recursively generate an example value for a schema.
 * Rules:
 *   1. If `example` is set, use it verbatim (spec authors win).
 *   2. If `default` is set, use that.
 *   3. If `enum`, pick first (or random in dynamic mode).
 *   4. Otherwise type-based generation.
 *   5. oneOf/anyOf → pick first branch. allOf → merge properties.
 */
export function generate(schema: Schema | undefined, opts: GeneratorOptions = {}): unknown {
  if (!schema || typeof schema !== 'object') return null;

  if (schema.example !== undefined) return schema.example;

  if (schema.examples) {
    // OpenAPI 3.1 allows both array and named-map forms.
    if (Array.isArray(schema.examples) && schema.examples.length > 0) {
      return schema.examples[0];
    }
    if (!Array.isArray(schema.examples)) {
      const first = Object.values(schema.examples)[0];
      if (first && typeof first === 'object' && 'value' in first) return first.value;
    }
  }

  if (schema.default !== undefined) return schema.default;

  if (Array.isArray(schema.enum) && schema.enum.length > 0) {
    if (opts.dynamic) {
      const rng = opts.rng ?? Math.random;
      return schema.enum[Math.floor(rng() * schema.enum.length)];
    }
    return schema.enum[0];
  }

  if (Array.isArray(schema.oneOf) && schema.oneOf.length > 0) {
    return generate(schema.oneOf[0], opts);
  }
  if (Array.isArray(schema.anyOf) && schema.anyOf.length > 0) {
    return generate(schema.anyOf[0], opts);
  }
  if (Array.isArray(schema.allOf) && schema.allOf.length > 0) {
    const merged: Schema = { type: 'object', properties: {}, required: [] };
    for (const part of schema.allOf) {
      if (part.properties) Object.assign(merged.properties!, part.properties);
      if (part.required) merged.required!.push(...part.required);
      if (part.type && !merged.type) merged.type = part.type;
    }
    return generate(merged, opts);
  }

  const t = pickType(schema) ?? (schema.properties ? 'object' : schema.items ? 'array' : 'string');

  switch (t) {
    case 'string':
      return genString(schema, opts);
    case 'integer':
    case 'number':
      return genNumber(schema, opts);
    case 'boolean':
      return opts.dynamic ? (opts.rng ?? Math.random)() > 0.5 : true;
    case 'null':
      return null;
    case 'array': {
      const itemSchema = schema.items ?? { type: 'string' };
      const count = Math.max(1, schema.minItems ?? 1);
      const out: unknown[] = [];
      for (let i = 0; i < count; i++) out.push(generate(itemSchema, opts));
      return out;
    }
    case 'object': {
      const obj: Record<string, unknown> = {};
      const props = schema.properties ?? {};
      for (const [k, v] of Object.entries(props)) {
        obj[k] = generate(v, opts);
      }
      return obj;
    }
    default:
      return null;
  }
}
