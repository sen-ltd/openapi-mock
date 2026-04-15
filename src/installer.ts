/**
 * Install mock routes from a loaded spec onto a Hono app.
 *
 * This is the one side-effectful module: it walks `spec.paths`, picks the
 * success response schema per operation, and calls app.METHOD() for each.
 * Everything else (generator, validator, loader) is pure.
 */

import { Hono } from 'hono';
import type { Context } from 'hono';
import { generate, makeRng, type Schema } from './generator.js';
import { validate } from './validator.js';
import { log } from './logging.js';
import type { OpenApiSpec, Operation, Method, Parameter } from './loader.js';

export interface InstallerOptions {
  realistic?: boolean;
  dynamic?: boolean;
  validateRequests?: boolean;
  seed?: number;
}

const METHODS: Method[] = ['get', 'post', 'put', 'patch', 'delete', 'options', 'head'];

export function createApp(spec: OpenApiSpec, opts: InstallerOptions = {}): Hono {
  const app = new Hono();
  const baseSeed = opts.seed ?? 1;

  // Build a routing table for 404 matching that mirrors the spec exactly —
  // we do NOT add a catch-all /health or similar, because this server serves
  // the user's spec, nothing more.
  for (const [rawPath, pathItem] of Object.entries(spec.paths)) {
    const honoPath = openapiToHonoPath(rawPath);
    const pathLevelParams = pathItem?.parameters ?? [];

    for (const method of METHODS) {
      const op = pathItem?.[method];
      if (!op) continue;
      installOne(app, method, honoPath, rawPath, op, pathLevelParams, opts, baseSeed);
    }
  }

  // Fallback 404 with same JSON shape so clients never get HTML error pages.
  app.all('*', (c) => c.json({ error: 'not in spec', path: c.req.path, method: c.req.method }, 404));

  return app;
}

function installOne(
  app: Hono,
  method: Method,
  honoPath: string,
  rawPath: string,
  op: Operation,
  pathLevelParams: Parameter[],
  opts: InstallerOptions,
  baseSeed: number,
): void {
  const { responseSchema, status } = pickSuccessResponse(op);
  const allParams = [...pathLevelParams, ...(op.parameters ?? [])];
  const requestBodySchema = pickJsonSchema(op.requestBody?.content);
  const requestRequired = op.requestBody?.required ?? false;

  // Stable per-route seed so different routes don't all return the same
  // canned integer when you curl them one after another. With --dynamic
  // we advance the RNG each request for variety.
  const routeKey = `${method.toUpperCase()} ${rawPath}`;
  const routeSeed = baseSeed + hashString(routeKey);

  const handler = async (c: Context) => {
    const started = Date.now();
    let status_ = status;
    const errors: unknown[] = [];

    if (opts.validateRequests) {
      const paramErrors = validateParams(c, allParams);
      errors.push(...paramErrors);

      if (requestBodySchema && hasRequestBody(method)) {
        try {
          const body = await c.req.json();
          errors.push(...validate(body, requestBodySchema));
        } catch {
          if (requestRequired) errors.push({ path: 'body', message: 'required and must be JSON' });
        }
      }

      if (errors.length > 0) {
        const ms = Date.now() - started;
        log({
          ts: new Date().toISOString(),
          method: method.toUpperCase(),
          path: c.req.path,
          status: 422,
          ms,
          match: routeKey,
          errors,
        });
        return c.json({ error: 'request does not match spec', details: errors }, 422);
      }
    }

    const reqCounter = counterFor(routeKey);
    const seed = opts.dynamic ? routeSeed + reqCounter : routeSeed;
    const rng = makeRng(seed);
    const body = generate(responseSchema, {
      realistic: opts.realistic,
      dynamic: opts.dynamic,
      rng,
    });

    const ms = Date.now() - started;
    log({
      ts: new Date().toISOString(),
      method: method.toUpperCase(),
      path: c.req.path,
      status: status_,
      ms,
      match: routeKey,
    });
    return c.json(body as never, status_ as 200);
  };

  switch (method) {
    case 'get':
      app.get(honoPath, handler);
      break;
    case 'post':
      app.post(honoPath, handler);
      break;
    case 'put':
      app.put(honoPath, handler);
      break;
    case 'patch':
      app.patch(honoPath, handler);
      break;
    case 'delete':
      app.delete(honoPath, handler);
      break;
    case 'options':
      app.options(honoPath, handler);
      break;
    case 'head':
      app.get(honoPath, handler); // Hono has no .head(), GET is a fine stand-in
      break;
  }
}

function hasRequestBody(m: Method): boolean {
  return m === 'post' || m === 'put' || m === 'patch';
}

function pickSuccessResponse(op: Operation): { responseSchema: Schema | undefined; status: number } {
  const responses = op.responses ?? {};
  // Prefer explicit 2xx in ascending order, then 'default'.
  const codes = Object.keys(responses).filter((c) => /^2\d\d$/.test(c)).sort();
  const chosen = codes[0] ?? (responses['default'] ? 'default' : undefined);
  if (!chosen) return { responseSchema: undefined, status: 200 };
  const content = responses[chosen]?.content;
  return {
    responseSchema: pickJsonSchema(content),
    status: chosen === 'default' ? 200 : Number(chosen),
  };
}

function pickJsonSchema(
  content: Record<string, { schema?: unknown }> | undefined,
): Schema | undefined {
  if (!content) return undefined;
  // Prefer application/json, fall back to first content type.
  const json = content['application/json'] ?? Object.values(content)[0];
  return json?.schema as Schema | undefined;
}

/**
 * Translate an OpenAPI path (`/pets/{id}`) into a Hono path (`/pets/:id`).
 */
export function openapiToHonoPath(p: string): string {
  return p.replace(/\{([^/}]+)\}/g, ':$1');
}

function validateParams(c: Context, params: Parameter[]): unknown[] {
  const errors: unknown[] = [];
  for (const p of params) {
    if (p.in === 'path') {
      const v = c.req.param(p.name);
      if (p.required && (v == null || v === '')) {
        errors.push({ path: `path.${p.name}`, message: 'required' });
        continue;
      }
      if (v != null && p.schema) {
        errors.push(...validate(coerce(v, p.schema as Schema), p.schema as Schema, `path.${p.name}`));
      }
    } else if (p.in === 'query') {
      const v = c.req.query(p.name);
      if (p.required && v == null) {
        errors.push({ path: `query.${p.name}`, message: 'required' });
        continue;
      }
      if (v != null && p.schema) {
        errors.push(...validate(coerce(v, p.schema as Schema), p.schema as Schema, `query.${p.name}`));
      }
    }
  }
  return errors;
}

/**
 * Query/path parameters are always strings on the wire, but the spec
 * usually types them as integer/number/boolean. Coerce before validating
 * so we don't flag every numeric query param as "expected integer, got string".
 */
function coerce(v: string, schema: Schema): unknown {
  const t = Array.isArray(schema.type) ? schema.type[0] : schema.type;
  if (t === 'integer') {
    const n = Number(v);
    return Number.isInteger(n) ? n : v;
  }
  if (t === 'number') {
    const n = Number(v);
    return Number.isNaN(n) ? v : n;
  }
  if (t === 'boolean') {
    if (v === 'true') return true;
    if (v === 'false') return false;
  }
  return v;
}

// --- tiny utilities ----------------------------------------------------

const counters = new Map<string, number>();
function counterFor(key: string): number {
  const next = (counters.get(key) ?? 0) + 1;
  counters.set(key, next);
  return next;
}

// test helper so unit tests can reset between cases
export function __resetCounters(): void {
  counters.clear();
}

function hashString(s: string): number {
  // djb2-ish, enough to scatter route seeds.
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return Math.abs(h);
}
