import { describe, it, expect } from 'vitest';
import { generate, makeRng, type Schema } from '../src/generator.js';

describe('generate primitives', () => {
  it('string default', () => {
    expect(generate({ type: 'string' })).toBe('string');
  });

  it('integer default 42', () => {
    expect(generate({ type: 'integer' })).toBe(42);
  });

  it('number default 0', () => {
    expect(generate({ type: 'number' })).toBe(0);
  });

  it('boolean default true', () => {
    expect(generate({ type: 'boolean' })).toBe(true);
  });

  it('null type', () => {
    expect(generate({ type: 'null' })).toBe(null);
  });

  it('nullable union picks non-null type', () => {
    expect(generate({ type: ['string', 'null'] } as Schema)).toBe('string');
  });
});

describe('generate example field wins', () => {
  it('uses example verbatim', () => {
    const schema: Schema = { type: 'string', example: 'hello world' };
    expect(generate(schema)).toBe('hello world');
  });

  it('object example wins over property walk', () => {
    const schema: Schema = {
      type: 'object',
      example: { custom: true },
      properties: { ignored: { type: 'string' } },
    };
    expect(generate(schema)).toEqual({ custom: true });
  });

  it('examples array first entry', () => {
    const schema: Schema = { type: 'string', examples: ['a', 'b'] };
    expect(generate(schema)).toBe('a');
  });

  it('examples map first value', () => {
    const schema: Schema = {
      type: 'string',
      examples: { one: { value: 'x' }, two: { value: 'y' } },
    };
    expect(generate(schema)).toBe('x');
  });

  it('default field used when no example', () => {
    const schema: Schema = { type: 'string', default: 'fallback' };
    expect(generate(schema)).toBe('fallback');
  });
});

describe('generate format hints', () => {
  it('realistic uuid is valid shape', () => {
    const out = generate({ type: 'string', format: 'uuid' }, { realistic: true, rng: makeRng(7) });
    expect(out).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });

  it('non-realistic uuid is zero uuid', () => {
    expect(generate({ type: 'string', format: 'uuid' })).toBe('00000000-0000-0000-0000-000000000000');
  });

  it('realistic email', () => {
    expect(generate({ type: 'string', format: 'email' }, { realistic: true })).toBe('user@example.com');
  });

  it('realistic date-time parses', () => {
    const out = generate({ type: 'string', format: 'date-time' }, { realistic: true }) as string;
    expect(Number.isNaN(Date.parse(out))).toBe(false);
  });

  it('realistic date is YYYY-MM-DD', () => {
    const out = generate({ type: 'string', format: 'date' }, { realistic: true }) as string;
    expect(out).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});

describe('generate string length constraints', () => {
  it('pads to minLength', () => {
    const out = generate({ type: 'string', minLength: 10 }) as string;
    expect(out.length).toBeGreaterThanOrEqual(10);
  });

  it('truncates to maxLength', () => {
    const out = generate({ type: 'string', maxLength: 3 }) as string;
    expect(out.length).toBeLessThanOrEqual(3);
  });
});

describe('generate number constraints', () => {
  it('clamps integer to minimum', () => {
    expect(generate({ type: 'integer', minimum: 100 })).toBe(100);
  });

  it('clamps integer to maximum', () => {
    expect(generate({ type: 'integer', maximum: 10 })).toBe(10);
  });
});

describe('generate arrays', () => {
  it('produces array with items', () => {
    const out = generate({ type: 'array', items: { type: 'integer' } });
    expect(out).toEqual([42]);
  });

  it('respects minItems', () => {
    const out = generate({ type: 'array', items: { type: 'string' }, minItems: 3 }) as unknown[];
    expect(out.length).toBe(3);
  });
});

describe('generate objects', () => {
  it('walks all properties', () => {
    const schema: Schema = {
      type: 'object',
      properties: {
        id: { type: 'integer', example: 1 },
        name: { type: 'string', example: 'Doug' },
      },
    };
    expect(generate(schema)).toEqual({ id: 1, name: 'Doug' });
  });

  it('nested object', () => {
    const schema: Schema = {
      type: 'object',
      properties: {
        meta: {
          type: 'object',
          properties: { version: { type: 'integer', example: 2 } },
        },
      },
    };
    expect(generate(schema)).toEqual({ meta: { version: 2 } });
  });
});

describe('enum handling', () => {
  it('picks first enum value by default', () => {
    expect(generate({ type: 'string', enum: ['a', 'b', 'c'] })).toBe('a');
  });

  it('dynamic mode picks via rng', () => {
    const rng = makeRng(99);
    const out = generate({ type: 'string', enum: ['a', 'b', 'c', 'd'] }, { dynamic: true, rng });
    expect(['a', 'b', 'c', 'd']).toContain(out);
  });
});

describe('composition', () => {
  it('oneOf picks first branch', () => {
    const schema: Schema = {
      oneOf: [{ type: 'integer', example: 1 }, { type: 'string', example: 'two' }],
    };
    expect(generate(schema)).toBe(1);
  });

  it('anyOf picks first branch', () => {
    const schema: Schema = { anyOf: [{ type: 'boolean' }, { type: 'integer' }] };
    expect(generate(schema)).toBe(true);
  });

  it('allOf merges object props', () => {
    const schema: Schema = {
      allOf: [
        { type: 'object', properties: { a: { type: 'integer', example: 1 } } },
        { type: 'object', properties: { b: { type: 'string', example: 'x' } } },
      ],
    };
    expect(generate(schema)).toEqual({ a: 1, b: 'x' });
  });
});

describe('seed determinism', () => {
  it('same seed → same output in dynamic mode', () => {
    const schema: Schema = { type: 'integer', minimum: 0, maximum: 1000 };
    const a = generate(schema, { dynamic: true, rng: makeRng(42) });
    const b = generate(schema, { dynamic: true, rng: makeRng(42) });
    expect(a).toBe(b);
  });

  it('different seeds → (usually) different output', () => {
    const schema: Schema = { type: 'integer', minimum: 0, maximum: 1_000_000 };
    const a = generate(schema, { dynamic: true, rng: makeRng(1) });
    const b = generate(schema, { dynamic: true, rng: makeRng(2) });
    expect(a).not.toBe(b);
  });
});
