import { describe, expect, it } from 'vitest';
import type { JsonSchema } from './contract.js';
import { apiParamProblems, unsupportedParamKeywords } from './params.js';

const problems = (params: JsonSchema, value: unknown) => apiParamProblems({ params }, value);
/** The messages for a value under the key `v`. */
const says = (schema: JsonSchema, v: unknown) =>
  problems({ type: 'object', properties: { v: schema } }, { v }).map((p) => p.message);
const ok = (schema: JsonSchema, ...values: unknown[]) => {
  for (const v of values) expect(says(schema, v), JSON.stringify(v)).toEqual([]);
};

describe('the problems of params', () => {
  it('type', () => {
    ok({ type: 'string' }, '', 'a');
    ok({ type: 'number' }, 0, -1.5);
    ok({ type: 'integer' }, 0, 1.0, -3);
    ok({ type: 'boolean' }, true, false);
    ok({ type: 'null' }, null);
    ok({ type: 'array' }, [], [1, 'a']);
    ok({ type: 'object' }, {}, { a: 1 });
    ok({ type: ['string', 'null'] }, 'a', null);
    ok({}, 1, null, 'a', [], {});
    expect(says({ type: 'string' }, 5)).toEqual(['v must be a string, not 5']);
    expect(says({ type: 'integer' }, 1.5)).toEqual(['v must be an integer, not 1.5']);
    expect(says({ type: 'number' }, '5')).toEqual(['v must be a finite number, not a string']);
    expect(says({ type: 'object' }, [])).toEqual(['v must be an object, not an array']);
    expect(says({ type: 'object' }, null)).toEqual(['v must be an object, not null']);
    expect(says({ type: 'array' }, { length: 0 })).toEqual(['v must be an array, not an object']);
    expect(says({ type: ['string', 'integer'] }, true)).toEqual([
      'v must be a string or an integer, not a boolean',
    ]);
  });

  it('numbers that JSON does not have never pass', () => {
    for (const n of [NaN, Infinity, -Infinity])
      for (const s of [{ type: 'number' }, { type: 'integer' }, { minimum: 0 }, { maximum: 0 }])
        expect(says(s, n), `${n} ${JSON.stringify(s)}`).toHaveLength(1);
    expect(says({ enum: [1] }, NaN)).toHaveLength(1);
  });

  it('enum and const, also of objects', () => {
    ok({ enum: ['a', 1, null, { x: [1] }] }, 'a', 1, null, { x: [1] });
    ok({ const: { a: 1, b: 2 } }, { b: 2, a: 1 });
    ok({ const: null }, null);
    expect(says({ enum: ['a', 'b'] }, 'c')).toEqual(['v must be one of "a", "b", not "c"']);
    expect(says({ const: 1 }, '1')).toEqual(['v must be 1, not "1"']);
    for (const v of [{ x: [2] }, { x: [1], y: 1 }, {}, [1]])
      expect(says({ enum: [{ x: [1] }] }, v)).toHaveLength(1);
  });

  it('ranges of numbers', () => {
    ok({ minimum: 0, maximum: 5 }, 0, 5, 'not a number');
    ok({ exclusiveMinimum: 0, exclusiveMaximum: 5 }, 0.1, 4.9);
    expect(says({ minimum: 0 }, -1)).toEqual(['v must be at least 0, not -1']);
    expect(says({ maximum: 5 }, 6)).toEqual(['v must be at most 5, not 6']);
    expect(says({ exclusiveMinimum: 0 }, 0)).toEqual(['v must be greater than 0, not 0']);
    expect(says({ exclusiveMaximum: 5 }, 5)).toEqual(['v must be less than 5, not 5']);
  });

  it('lengths of strings count code points', () => {
    ok({ minLength: 1, maxLength: 2 }, 'a', 'ab', '\u{1F600}\u{1F600}');
    expect(says({ minLength: 2 }, '\u{1F600}')).toEqual([
      'v must have at least 2 characters, not 1',
    ]);
    expect(says({ maxLength: 1 }, 'ab')).toEqual(['v must have at most 1 character, not 2']);
  });

  it('arrays', () => {
    ok({ items: { type: 'number' }, minItems: 1, maxItems: 2 }, [1], [1, 2]);
    expect(says({ minItems: 1 }, [])).toEqual(['v must have at least 1 item, not 0']);
    expect(says({ maxItems: 1 }, [1, 2])).toEqual(['v must have at most 1 item, not 2']);
    expect(says({ items: { type: 'number' } }, [1, 'a', null])).toEqual([
      'v[1] must be a finite number, not a string',
      'v[2] must be a finite number, not null',
    ]);
    // eslint-disable-next-line no-sparse-arrays
    for (const v of [[1, , 2], [undefined], new Array(4_000_000_000)])
      for (const s of [{ type: 'array' }, { items: {} }, { items: { type: 'number' } }])
        expect(says(s, v)[0]).toMatch(/^v\[\d\] is an empty place in the array$/);
  });

  it('objects: required, properties, minProperties', () => {
    const schema = {
      type: 'object',
      required: ['a', 'b'],
      properties: { a: { type: 'string' }, b: {} },
      minProperties: 1,
    };
    expect(problems(schema, { a: 'x', b: null, c: 1 })).toEqual([]);
    expect(problems(schema, { a: 1, b: undefined })).toEqual([
      { path: ['b'], message: 'b is required' },
      { path: ['a'], message: 'a must be a string, not 1' },
    ]);
    expect(says({ minProperties: 1 }, { a: undefined })).toEqual([
      'v must have at least 1 field, not 0',
    ]);
  });

  it('additionalProperties: false and a schema', () => {
    const closed = { properties: { afterSeq: {} }, additionalProperties: false };
    expect(problems(closed, { afterseq: 1 })).toEqual([
      { path: ['afterseq'], message: 'unknown param afterseq; the known ones here: afterSeq' },
    ]);
    expect(problems({ additionalProperties: false }, { a: 1 })[0]!.message).toBe(
      'unknown param a; none is known here',
    );
    const open = { properties: { a: {} }, additionalProperties: { type: 'number' } };
    expect(problems(open, { a: 'x', b: 1 })).toEqual([]);
    expect(problems(open, { 'b c': 'x' })).toEqual([
      { path: ['b c'], message: '["b c"] must be a finite number, not a string' },
    ]);
  });

  it('no params are checked as {}, an array is no object', () => {
    const schema = { type: 'object', required: ['a'] };
    for (const none of [undefined, null])
      expect(problems(schema, none)).toEqual([{ path: ['a'], message: 'a is required' }]);
    expect(problems({ type: 'object' }, [])).toEqual([
      { path: [], message: 'the params must be an object, not an array' },
    ]);
  });

  it('gives all problems with their places', () => {
    const schema = {
      type: 'object',
      required: ['id'],
      properties: {
        ops: { type: 'array', items: { type: 'object', properties: { x: { type: 'number' } } } },
        n: { type: 'integer', minimum: 0, maximum: -5 },
      },
      additionalProperties: false,
    };
    const found = problems(schema, { ops: [{ x: 'a' }, 3], n: -1, m: 1 });
    expect(found.map((p) => p.path)).toEqual([
      ['id'],
      ['ops', 0, 'x'],
      ['ops', 1],
      ['n'],
      ['n'],
      ['m'],
    ]);
    for (const p of found) expect(Object.keys(p)).toEqual(['path', 'message']);
  });
});

describe('oneOf and anyOf', () => {
  const seek = {
    type: 'object',
    properties: { tick: { type: 'integer' }, frame: { type: 'integer' } },
    oneOf: [{ required: ['tick'] }, { required: ['frame'] }],
    additionalProperties: false,
  };

  it('oneOf takes exactly one form, anyOf at least one', () => {
    expect(problems(seek, { tick: 1 })).toEqual([]);
    expect(problems(seek, { tick: 1, frame: 1 }).map((p) => p.message)).toEqual([
      'the params must match only one of 2 forms, not several: 1 (with tick), 2 (with frame)',
    ]);
    expect(problems(seek, {}).map((p) => p.message)).toEqual([
      'the params must match exactly one of 2 forms: (1) tick is required; (2) frame is required',
    ]);
    const any = { ...seek, oneOf: undefined, anyOf: seek.oneOf };
    expect(problems(any, { tick: 1, frame: 1 })).toEqual([]);
    expect(problems(any, {})).toHaveLength(1);
  });

  it('of forms with different types', () => {
    const value = { oneOf: [{ type: 'number' }, { type: 'array', items: { type: 'number' } }] };
    ok(value, 1, [1, 2]);
    expect(says(value, 'x')).toEqual([
      'v must match exactly one of 2 forms: (1) v must be a finite number, not a string; (2) v must be an array, not a string',
    ]);
    // the array was meant: its own problem is told
    expect(says(value, [1, 'x'])).toEqual(['v[1] must be a finite number, not a string']);
  });

  it('a constant tells which form was meant', () => {
    const op = (name: string, props: JsonSchema) => ({
      type: 'object',
      required: ['op', ...Object.keys(props)],
      properties: { op: { const: name }, ...props },
    });
    const schema = {
      oneOf: [op('move', { x: { type: 'number' } }), op('hide', { id: { enum: ['a', 'b'] } })],
    };
    expect(says(schema, { op: 'hide', id: 'c' })).toEqual([
      'v.id must be one of "a", "b", not "c"',
    ]);
    expect(says(schema, { op: 'move' })).toEqual(['v.x is required']);
    expect(says(schema, { op: 'fly' })).toEqual([
      'v must match exactly one of 2 forms: (1) v.op must be "move", not "fly"; (2) v.op must be "hide", not "fly"',
    ]);
  });
});

describe('params from outside', () => {
  const json = (text: string): unknown => JSON.parse(text);

  it('names of Object.prototype are names like others', () => {
    const closed = { type: 'object', properties: { a: {} }, additionalProperties: false };
    for (const key of ['__proto__', 'constructor', 'toString', 'hasOwnProperty'])
      expect(problems(closed, json(`{"${key}": {"a": 1}}`)).map((p) => p.path)).toEqual([[key]]);
    // they do not count as given
    for (const key of ['__proto__', 'constructor', 'toString'])
      expect(problems({ required: [key] }, {})).toEqual([
        { path: [key], message: `${key} is required` },
      ]);
    const own = { properties: json('{"__proto__": {"type": "number"}}') };
    expect(problems(own, json('{"__proto__": "x"}'))).toHaveLength(1);
    expect(problems(own, json('{"__proto__": 1}'))).toEqual([]);
    expect(says({ const: { a: 1 } }, json('{"__proto__": {"a": 1}}'))).toHaveLength(1);
    expect(({} as { a?: unknown }).a).toBeUndefined();
  });

  it('survives a deep nesting', () => {
    let deep: unknown = 1;
    for (let i = 0; i < 100_000; i++) deep = [deep];
    expect(says({ type: 'array' }, deep)).toEqual([]);
    expect(says({ type: 'string' }, deep)).toHaveLength(1);
    expect(says({ enum: [[[1]]] }, deep)).toHaveLength(1);
    expect(says({ items: { items: { type: 'number' } } }, deep)).toHaveLength(1);
  });

  it('a long list with a problem in every entry gives 100 and says that there are more', () => {
    const schema = { type: 'array', items: { type: 'object', required: ['a', 'b'] } };
    const found = problems(schema, new Array(1_000_000).fill({}));
    expect(found).toHaveLength(101);
    expect(found[99]!.path).toEqual([49, 'b']);
    expect(found[100]).toEqual({ path: [], message: 'there are more problems than these 100' });
    expect(problems(schema, new Array(50).fill({}))).toHaveLength(100);
    // one problem at the end is still found
    const list = new Array(200_000).fill({ a: 1, b: 1 });
    list.push(1);
    expect(problems(schema, list).map((p) => p.path)).toEqual([[200_000]]);
  });

  it('does not touch the entries of a list that is too long', () => {
    let read = 0;
    const list = new Proxy(new Array(1000).fill('x'), {
      get(target, key, self) {
        if (typeof key === 'string' && /^\d+$/.test(key)) read++;
        return Reflect.get(target, key, self) as unknown;
      },
    });
    const items = { type: 'array', items: { type: 'number' } };
    expect(says({ ...items, maxItems: 999 }, list)).toEqual([
      'v must have at most 999 items, not 1000',
    ]);
    expect(read).toBe(0);
    expect(says({ ...items, maxItems: 1000 }, list)).toHaveLength(101);
    expect(read).toBeGreaterThan(0);
  });

  it('lists the keys of an object no more often for more values to compare with', () => {
    const listings = (schema: (size: number) => JsonSchema, value: object) =>
      [1, 50].map((size) => {
        let n = 0;
        const counted = new Proxy(value, {
          ownKeys(target) {
            n++;
            return Reflect.ownKeys(target);
          },
        });
        expect(says(schema(size), counted)).toHaveLength(1);
        return n;
      });
    const values = (size: number) => Array.from({ length: size }, (_, a) => ({ a }));
    const [one, many] = listings((size) => ({ enum: values(size) }), { a: -1, b: 1 });
    expect(many).toBe(one);
    const forms = listings((size) => ({ anyOf: values(size).map((v) => ({ const: v })) }), {
      a: -1,
      b: 1,
    });
    expect(forms[1]).toBe(forms[0]);
  });

  it('does not copy long names and values', () => {
    const long = '\u{1F600}'.repeat(100_000);
    const closed = { properties: { v: { enum: ['a'] } }, additionalProperties: false };
    const text = JSON.stringify(problems(closed, { v: long, [long]: 1 }));
    expect(text.length).toBeLessThan(1500);
    const open = { additionalProperties: { type: 'number' } };
    expect(JSON.stringify(problems(open, { [long]: 'x' })).length).toBeLessThan(1500);
  });
});

describe('keywords that are not checked', () => {
  const unsupported = (params: JsonSchema) => unsupportedParamKeywords({ params });

  it('names their places, and leaves notes and names of params alone', () => {
    expect(
      unsupported({
        type: 'object',
        description: '',
        title: '',
        default: { pattern: 1 },
        examples: [],
        $comment: '',
        required: ['pattern'],
        properties: { pattern: { type: 'string', format: 'uri' }, constructor: { enum: [1] } },
        additionalProperties: true,
      }),
    ).toEqual([]);
    expect(
      unsupported({
        $ref: '#/x',
        constructor: 1,
        properties: { a: { pattern: '^a' }, b: { items: { multipleOf: 2 } } },
        additionalProperties: { not: {} },
        oneOf: [{}, { allOf: [] }],
      }),
    ).toEqual([
      '$ref',
      'constructor',
      'properties.a.pattern',
      'properties.b.items.multipleOf',
      'additionalProperties.not',
      'oneOf[1].allOf',
    ]);
  });

  it('a value a keyword cannot be checked with counts too, and does not break the check', () => {
    const schema = {
      type: 'strin',
      required: 'a',
      minimum: '0',
      exclusiveMinimum: true,
      items: [{ type: 'string' }],
      oneOf: [],
      minLength: -1,
      properties: { a: 1 },
    };
    expect(unsupported(schema)).toEqual([
      'type',
      'required',
      'minimum',
      'exclusiveMinimum',
      'items',
      'oneOf',
      'minLength',
      'properties.a',
    ]);
    for (const v of [1, 'a', [1], { a: 1 }]) expect(problems(schema, v)).toEqual([]);
  });
});
