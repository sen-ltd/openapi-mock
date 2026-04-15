import { describe, it, expect } from 'vitest';
import { validate } from '../src/validator.js';
import type { Schema } from '../src/generator.js';

describe('validate primitives', () => {
  it('happy path object', () => {
    const schema: Schema = {
      type: 'object',
      required: ['name', 'qty'],
      properties: { name: { type: 'string' }, qty: { type: 'integer' } },
    };
    expect(validate({ name: 'a', qty: 3 }, schema)).toEqual([]);
  });

  it('missing required', () => {
    const schema: Schema = {
      type: 'object',
      required: ['name', 'qty'],
      properties: { name: { type: 'string' }, qty: { type: 'integer' } },
    };
    const errs = validate({ name: 'a' }, schema);
    expect(errs).toHaveLength(1);
    expect(errs[0]?.path).toBe('qty');
  });

  it('wrong type', () => {
    const schema: Schema = {
      type: 'object',
      properties: { qty: { type: 'integer' } },
    };
    const errs = validate({ qty: 'three' }, schema);
    expect(errs).toHaveLength(1);
    expect(errs[0]?.message).toMatch(/expected integer/);
  });

  it('string too short', () => {
    const schema: Schema = { type: 'string', minLength: 5 };
    const errs = validate('hi', schema);
    expect(errs[0]?.message).toMatch(/too short/);
  });

  it('string too long', () => {
    const schema: Schema = { type: 'string', maxLength: 3 };
    const errs = validate('longer', schema);
    expect(errs[0]?.message).toMatch(/too long/);
  });

  it('number out of range low', () => {
    const schema: Schema = { type: 'integer', minimum: 10 };
    const errs = validate(1, schema);
    expect(errs[0]?.message).toMatch(/below minimum/);
  });

  it('number out of range high', () => {
    const schema: Schema = { type: 'integer', maximum: 10 };
    const errs = validate(100, schema);
    expect(errs[0]?.message).toMatch(/above maximum/);
  });

  it('enum mismatch', () => {
    const schema: Schema = { type: 'string', enum: ['a', 'b'] };
    const errs = validate('z', schema);
    expect(errs[0]?.message).toMatch(/not in enum/);
  });

  it('array item validation', () => {
    const schema: Schema = { type: 'array', items: { type: 'integer' } };
    const errs = validate([1, 'two', 3], schema);
    expect(errs).toHaveLength(1);
    expect(errs[0]?.path).toBe('[1]');
  });

  it('nullable accepts null', () => {
    const schema: Schema = { type: ['string', 'null'] } as Schema;
    expect(validate(null, schema)).toEqual([]);
  });

  it('nested required', () => {
    const schema: Schema = {
      type: 'object',
      properties: {
        inner: {
          type: 'object',
          required: ['x'],
          properties: { x: { type: 'integer' } },
        },
      },
    };
    const errs = validate({ inner: {} }, schema);
    expect(errs).toHaveLength(1);
    expect(errs[0]?.path).toBe('inner.x');
  });

  it('oneOf succeeds if any branch matches', () => {
    const schema: Schema = {
      oneOf: [{ type: 'integer' }, { type: 'string' }],
    };
    expect(validate(42, schema)).toEqual([]);
    expect(validate('hi', schema)).toEqual([]);
  });
});
