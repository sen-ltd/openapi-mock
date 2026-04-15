import { describe, it, expect } from 'vitest';
import { loadSpecFromFile, loadSpecFromText, resolveRefs, SpecLoadError } from '../src/loader.js';
import { resolve } from 'node:path';

const here = (p: string) => resolve(__dirname, p);

describe('loader', () => {
  it('loads a simple yaml file', () => {
    const spec = loadSpecFromFile(here('fixtures/simple.yaml'));
    expect(spec.paths['/ping']?.get).toBeDefined();
  });

  it('resolves internal $refs', () => {
    const spec = loadSpecFromFile(here('fixtures/petstore.yaml'));
    const op = spec.paths['/pets']?.get;
    const schema = op?.responses?.['200']?.content?.['application/json']?.schema as Record<string, unknown>;
    // After resolveRefs, the array items should be the inlined Pet object
    expect((schema.items as Record<string, unknown>).type).toBe('object');
    expect(((schema.items as Record<string, unknown>).properties as Record<string, unknown>).id).toBeDefined();
  });

  it('throws on empty spec', () => {
    expect(() => loadSpecFromText('')).toThrow(SpecLoadError);
  });

  it('throws on spec with no paths', () => {
    expect(() => loadSpecFromText('openapi: 3.0.3\ninfo:\n  title: x\n  version: 1')).toThrow(SpecLoadError);
  });

  it('leaves unresolvable $ref in place without crashing', () => {
    const spec = loadSpecFromText(`
openapi: 3.0.3
info: {title: x, version: '1'}
paths:
  /x:
    get:
      responses:
        '200':
          content:
            application/json:
              schema:
                $ref: '#/components/schemas/DoesNotExist'
`);
    const s = spec.paths['/x']?.get?.responses?.['200']?.content?.['application/json']?.schema;
    expect(s).toEqual({ $ref: '#/components/schemas/DoesNotExist' });
  });

  it('handles recursive refs without stack overflow', () => {
    const spec = loadSpecFromText(`
openapi: 3.0.3
info: {title: x, version: '1'}
paths:
  /x:
    get:
      responses:
        '200':
          content:
            application/json:
              schema:
                $ref: '#/components/schemas/Node'
components:
  schemas:
    Node:
      type: object
      properties:
        name: {type: string}
        child: {$ref: '#/components/schemas/Node'}
`);
    // Should not hang or overflow.
    expect(spec.paths['/x']?.get?.responses?.['200']).toBeDefined();
  });

  it('resolveRefs on already-inline spec is a no-op', () => {
    const spec = { paths: { '/x': { get: { responses: { '200': {} } } } } };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const out = resolveRefs(spec as any);
    expect(out.paths['/x']).toBeDefined();
  });
});
