/**
 * Pure request validator.
 *
 * Given a JSON body (or query/path object) and a schema, produce a list of
 * human-readable error strings. Empty array = valid.
 *
 * This is deliberately a subset of JSON Schema — just enough to catch the
 * mistakes people actually make during contract testing:
 *   - wrong type
 *   - missing required field
 *   - string too short/long
 *   - number out of range
 *   - enum mismatch
 *
 * Not supported: patternProperties, dependencies, conditionals, format
 * assertions (a string with format: email is accepted even if it's not an
 * email — matching the usual OpenAPI semantics where format is annotation
 * rather than constraint).
 */

import type { Schema } from './generator.js';

export interface ValidationError {
  path: string;
  message: string;
}

export function validate(value: unknown, schema: Schema | undefined, path = ''): ValidationError[] {
  if (!schema) return [];
  const errors: ValidationError[] = [];

  // Unwrap trivial composites.
  if (schema.allOf) {
    for (const part of schema.allOf) errors.push(...validate(value, part, path));
    return errors;
  }
  // For oneOf/anyOf we pick the first branch that validates, matching
  // how our generator picks first — this keeps encode/decode symmetric.
  if (schema.oneOf || schema.anyOf) {
    const branches = (schema.oneOf ?? schema.anyOf)!;
    let best: ValidationError[] | null = null;
    for (const branch of branches) {
      const sub = validate(value, branch, path);
      if (sub.length === 0) return [];
      if (!best || sub.length < best.length) best = sub;
    }
    return best ?? [];
  }

  const t = Array.isArray(schema.type) ? schema.type.find((x) => x !== 'null') : schema.type;

  if (value === null) {
    if (Array.isArray(schema.type) && schema.type.includes('null')) return [];
    if (t == null) return [];
    return [{ path, message: `expected ${t}, got null` }];
  }

  if (t === 'object' || (!t && schema.properties)) {
    if (typeof value !== 'object' || Array.isArray(value)) {
      return [{ path, message: `expected object, got ${describe(value)}` }];
    }
    const obj = value as Record<string, unknown>;
    for (const req of schema.required ?? []) {
      if (!(req in obj)) errors.push({ path: join(path, req), message: 'required' });
    }
    for (const [k, sub] of Object.entries(schema.properties ?? {})) {
      if (k in obj) errors.push(...validate(obj[k], sub, join(path, k)));
    }
    return errors;
  }

  if (t === 'array' || (!t && schema.items)) {
    if (!Array.isArray(value)) {
      return [{ path, message: `expected array, got ${describe(value)}` }];
    }
    if (schema.minItems != null && value.length < schema.minItems) {
      errors.push({ path, message: `array too short (min ${schema.minItems})` });
    }
    if (schema.maxItems != null && value.length > schema.maxItems) {
      errors.push({ path, message: `array too long (max ${schema.maxItems})` });
    }
    if (schema.items) {
      for (let i = 0; i < value.length; i++) {
        errors.push(...validate(value[i], schema.items, `${path}[${i}]`));
      }
    }
    return errors;
  }

  if (t === 'string') {
    if (typeof value !== 'string') {
      return [{ path, message: `expected string, got ${describe(value)}` }];
    }
    if (schema.minLength != null && value.length < schema.minLength) {
      errors.push({ path, message: `string too short (min ${schema.minLength})` });
    }
    if (schema.maxLength != null && value.length > schema.maxLength) {
      errors.push({ path, message: `string too long (max ${schema.maxLength})` });
    }
  } else if (t === 'integer') {
    if (typeof value !== 'number' || !Number.isInteger(value)) {
      return [{ path, message: `expected integer, got ${describe(value)}` }];
    }
  } else if (t === 'number') {
    if (typeof value !== 'number') {
      return [{ path, message: `expected number, got ${describe(value)}` }];
    }
  } else if (t === 'boolean') {
    if (typeof value !== 'boolean') {
      return [{ path, message: `expected boolean, got ${describe(value)}` }];
    }
  }

  if (typeof value === 'number') {
    if (schema.minimum != null && value < schema.minimum) {
      errors.push({ path, message: `below minimum ${schema.minimum}` });
    }
    if (schema.maximum != null && value > schema.maximum) {
      errors.push({ path, message: `above maximum ${schema.maximum}` });
    }
  }

  if (Array.isArray(schema.enum) && !schema.enum.includes(value as never)) {
    errors.push({ path, message: `not in enum ${JSON.stringify(schema.enum)}` });
  }

  return errors;
}

function join(a: string, b: string): string {
  return a ? `${a}.${b}` : b;
}

function describe(v: unknown): string {
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'array';
  return typeof v;
}
