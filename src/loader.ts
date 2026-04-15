/**
 * Load and normalize an OpenAPI spec from disk.
 *
 * Responsibilities:
 *   - Parse YAML or JSON (yaml lib handles both since JSON is a YAML subset).
 *   - Resolve internal $ref's only — #/components/schemas/Pet style.
 *   - External refs (http://, ./other.yaml) are out of scope, documented.
 *   - Return a plain object ready for the installer.
 *
 * We deliberately do not use swagger-parser or openapi-types. Resolving $refs
 * is a 30-line walk and importing a 5MB dep to do it is how you end up with
 * 200MB Docker images.
 */

import { readFileSync } from 'node:fs';
import { parse as parseYaml } from 'yaml';

export interface OpenApiSpec {
  openapi?: string;
  info?: { title?: string; version?: string };
  paths: Record<string, PathItem>;
  components?: { schemas?: Record<string, unknown> };
  [k: string]: unknown;
}

export type Method = 'get' | 'post' | 'put' | 'patch' | 'delete' | 'options' | 'head';

export interface Operation {
  operationId?: string;
  parameters?: Parameter[];
  requestBody?: { content?: Record<string, { schema?: unknown }>; required?: boolean };
  responses?: Record<string, { content?: Record<string, { schema?: unknown }>; description?: string }>;
}

export interface Parameter {
  name: string;
  in: 'path' | 'query' | 'header' | 'cookie';
  required?: boolean;
  schema?: unknown;
}

export type PathItem = Partial<Record<Method, Operation>> & {
  parameters?: Parameter[];
};

export class SpecLoadError extends Error {}

export function loadSpecFromFile(path: string): OpenApiSpec {
  let text: string;
  try {
    text = readFileSync(path, 'utf-8');
  } catch (err) {
    throw new SpecLoadError(`Cannot read spec file: ${path} — ${(err as Error).message}`);
  }
  return loadSpecFromText(text);
}

export function loadSpecFromText(text: string): OpenApiSpec {
  let raw: unknown;
  try {
    raw = parseYaml(text);
  } catch (err) {
    throw new SpecLoadError(`Failed to parse YAML/JSON: ${(err as Error).message}`);
  }
  if (!raw || typeof raw !== 'object') {
    throw new SpecLoadError('Spec is empty or not an object');
  }
  const spec = raw as OpenApiSpec;
  if (!spec.paths || typeof spec.paths !== 'object') {
    throw new SpecLoadError('Spec has no `paths` section');
  }
  return resolveRefs(spec);
}

/**
 * Walk the spec and replace `{$ref: "#/..."}` objects with the pointed-to
 * value. Tracks visited refs so recursive schemas don't explode the stack.
 *
 * External refs (http://, ./foo.yaml#/...) are left untouched; they'll show up
 * as `{$ref: ...}` and the generator will render them as null — this is by
 * design, we'd rather degrade gracefully than fail to start.
 */
export function resolveRefs(spec: OpenApiSpec): OpenApiSpec {
  const root = spec as unknown as Record<string, unknown>;

  function lookup(pointer: string, seen: Set<string>): unknown {
    if (!pointer.startsWith('#/')) return { $ref: pointer }; // external, leave as-is
    if (seen.has(pointer)) return null; // break cycle
    const parts = pointer.slice(2).split('/').map(decodeSegment);
    let node: unknown = root;
    for (const p of parts) {
      if (node && typeof node === 'object' && p in (node as Record<string, unknown>)) {
        node = (node as Record<string, unknown>)[p];
      } else {
        return { $ref: pointer }; // unresolved, leave as-is
      }
    }
    const nextSeen = new Set(seen);
    nextSeen.add(pointer);
    return walk(node, nextSeen);
  }

  function walk(node: unknown, seen: Set<string>): unknown {
    if (!node || typeof node !== 'object') return node;
    if (Array.isArray(node)) return node.map((n) => walk(n, seen));
    const obj = node as Record<string, unknown>;
    if (typeof obj.$ref === 'string') {
      return lookup(obj.$ref, seen);
    }
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj)) out[k] = walk(v, seen);
    return out;
  }

  return walk(spec, new Set()) as OpenApiSpec;
}

function decodeSegment(s: string): string {
  // JSON Pointer escapes ~0→~ and ~1→/
  return s.replace(/~1/g, '/').replace(/~0/g, '~');
}
