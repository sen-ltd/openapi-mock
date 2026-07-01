import { describe, it, expect, beforeEach } from 'vitest';
import { createApp, openapiToHonoPath, __resetCounters } from '../src/installer.js';
import { loadSpecFromFile } from '../src/loader.js';
import { resolve } from 'node:path';

const here = (p: string) => resolve(__dirname, p);

beforeEach(() => __resetCounters());

describe('openapiToHonoPath', () => {
  it('translates {param} to :param', () => {
    expect(openapiToHonoPath('/pets/{petId}')).toBe('/pets/:petId');
  });
  it('handles multiple params', () => {
    expect(openapiToHonoPath('/users/{uid}/pets/{pid}')).toBe('/users/:uid/pets/:pid');
  });
  it('passes root path unchanged', () => {
    expect(openapiToHonoPath('/')).toBe('/');
  });
});

describe('installer with petstore', () => {
  const spec = loadSpecFromFile(here('fixtures/petstore.yaml'));

  it('GET /pets returns an array with Pet shape', async () => {
    const app = createApp(spec);
    const res = await app.request('/pets');
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Array.isArray(body)).toBe(true);
    expect(body[0]).toHaveProperty('id');
    expect(body[0]).toHaveProperty('name');
    expect(body[0].id).toBe(1); // example from spec
    expect(body[0].name).toBe('Doug');
  });

  it('GET /pets/1 returns a single Pet', async () => {
    const app = createApp(spec);
    const res = await app.request('/pets/1');
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toHaveProperty('id');
    expect(body).toHaveProperty('name');
  });

  it('POST /pets returns 201', async () => {
    const app = createApp(spec);
    const res = await app.request('/pets', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Ein' }),
    });
    expect(res.status).toBe(201);
  });

  it('undefined paths return 404 in our JSON shape', async () => {
    const app = createApp(spec);
    const res = await app.request('/not-in-spec');
    expect(res.status).toBe(404);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe('not in spec');
  });

  it('does not auto-install /health (users spec only)', async () => {
    const app = createApp(spec);
    const res = await app.request('/health');
    expect(res.status).toBe(404);
  });
});

describe('installer with simple.yaml and --validate', () => {
  const spec = loadSpecFromFile(here('fixtures/simple.yaml'));

  it('POST /items with valid body succeeds', async () => {
    const app = createApp(spec, { validateRequests: true });
    const res = await app.request('/items', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'widget', qty: 5 }),
    });
    expect(res.status).toBe(201);
  });

  it('POST /items with missing field returns 422', async () => {
    const app = createApp(spec, { validateRequests: true });
    const res = await app.request('/items', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'widget' }),
    });
    expect(res.status).toBe(422);
    const body = (await res.json()) as { error: string; details: unknown[] };
    expect(body.error).toMatch(/does not match/);
    expect(body.details.length).toBeGreaterThan(0);
  });

  it('POST /items with wrong type returns 422', async () => {
    const app = createApp(spec, { validateRequests: true });
    const res = await app.request('/items', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'widget', qty: 'five' }),
    });
    expect(res.status).toBe(422);
  });

  it('GET /ping returns example message', async () => {
    const app = createApp(spec);
    const res = await app.request('/ping');
    expect(res.status).toBe(200);
    const body = (await res.json()) as { message: string };
    expect(body.message).toBe('pong');
  });
});

describe('installer with xquik OpenAPI fixture', () => {
  const spec = loadSpecFromFile(here('fixtures/xquik.yaml'));

  it('GET search returns a paginated tweet response shape', async () => {
    const app = createApp(spec, { validateRequests: true });
    const res = await app.request('/api/v1/x/tweets/search?q=openapi&limit=20');
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      data: Array<{ id: string; text: string; authorUsername?: string }>;
      nextCursor?: string;
    };
    expect(Array.isArray(body.data)).toBe(true);
    expect(body.data[0]?.id).toBe('1900000000000000000');
    expect(body.data[0]?.text).toBe('OpenAPI fixtures keep examples realistic.');
    expect(body.nextCursor).toBe('cursor-2');
  });

  it('GET search validates the required query parameter', async () => {
    const app = createApp(spec, { validateRequests: true });
    const res = await app.request('/api/v1/x/tweets/search');
    expect(res.status).toBe(422);
    const body = (await res.json()) as { error: string; details: Array<{ path: string }> };
    expect(body.error).toMatch(/does not match/);
    expect(body.details[0]?.path).toBe('query.q');
  });
});

describe('dynamic mode varies across calls', () => {
  it('--dynamic returns different data between calls', async () => {
    // A spec whose schema has no `example` so the generator actually
    // uses the RNG.
    const dynSpec = {
      openapi: '3.0.3',
      info: { title: 'x', version: '1' },
      paths: {
        '/rand': {
          get: {
            responses: {
              '200': {
                content: {
                  'application/json': {
                    schema: {
                      type: 'object',
                      properties: {
                        n: { type: 'integer', minimum: 0, maximum: 1_000_000 },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const app = createApp(dynSpec as any, { dynamic: true });
    const r1 = (await (await app.request('/rand')).json()) as { n: number };
    const r2 = (await (await app.request('/rand')).json()) as { n: number };
    const r3 = (await (await app.request('/rand')).json()) as { n: number };
    // With dynamic + request counter advancing, at least one should differ.
    const all = [r1.n, r2.n, r3.n];
    expect(new Set(all).size).toBeGreaterThan(1);
  });

  it('without --dynamic returns same data', async () => {
    const dynSpec = {
      openapi: '3.0.3',
      info: { title: 'x', version: '1' },
      paths: {
        '/stable': {
          get: {
            responses: {
              '200': {
                content: {
                  'application/json': {
                    schema: { type: 'object', properties: { n: { type: 'integer' } } },
                  },
                },
              },
            },
          },
        },
      },
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const app = createApp(dynSpec as any);
    const r1 = (await (await app.request('/stable')).json()) as { n: number };
    const r2 = (await (await app.request('/stable')).json()) as { n: number };
    expect(r1.n).toBe(r2.n);
  });
});
