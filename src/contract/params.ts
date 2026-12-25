/**
 * Checks the params of a call against the method's schema, and tells which keywords of a schema it
 * cannot check. A small part of JSON Schema, enough for the params of methods. The schema is the
 * app's own and trusted; the params come from outside.
 */
import type { ApiMethodSpec, JsonSchema } from './contract.js';

/** `message` names the place too, so that it can be shown alone. */
export type ApiParamProblem = { path: (string | number)[]; message: string };

/** A bad list of a million entries must not become a million problems in memory and in the answer. */
const PROBLEM_LIMIT = 100;
/** Names and values from outside are cut in messages and paths. */
const NAME_LENGTH = 100;
const VALUE_LENGTH = 40;
/** How many names, enum values or forms a message lists. */
const LIST_LENGTH = 30;

const TYPES = ['object', 'array', 'string', 'number', 'integer', 'boolean', 'null'];

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const isSchema = (v: unknown): boolean => typeof v === 'boolean' || isRecord(v);
const isType = (v: unknown): boolean => typeof v === 'string' && TYPES.includes(v);
const isCount = (v: unknown): boolean => Number.isSafeInteger(v) && (v as number) >= 0;
const isNonEmptyListOf = (v: unknown, of: (e: unknown) => boolean): boolean =>
  Array.isArray(v) && v.length > 0 && v.every(of);

/** The keywords that are checked, each with the values it can be checked with. */
const CHECKED: ReadonlyMap<string, (v: unknown) => boolean> = new Map([
  ['type', (v) => isType(v) || isNonEmptyListOf(v, isType)],
  ['enum', (v) => Array.isArray(v)],
  ['const', () => true],
  ['required', (v) => Array.isArray(v) && v.every((k) => typeof k === 'string')],
  ['properties', isRecord],
  ['additionalProperties', isSchema],
  ['minProperties', isCount],
  ['items', isSchema],
  ['minItems', isCount],
  ['maxItems', isCount],
  ['minLength', isCount],
  ['maxLength', isCount],
  ['minimum', Number.isFinite],
  ['maximum', Number.isFinite],
  ['exclusiveMinimum', Number.isFinite],
  ['exclusiveMaximum', Number.isFinite],
  ['oneOf', (v) => isNonEmptyListOf(v, isSchema)],
  ['anyOf', (v) => isNonEmptyListOf(v, isSchema)],
]);

/** Keywords that only describe. */
const NOTES: ReadonlySet<string> = new Set([
  'description',
  'title',
  'default',
  'examples',
  'format',
  '$comment',
]);

/** The value of a keyword; undefined when it is absent or cannot be checked. */
function keyword<T>(schema: JsonSchema, name: string): T | undefined {
  if (!Object.hasOwn(schema, name)) return undefined;
  return CHECKED.get(name)?.(schema[name]) ? (schema[name] as T) : undefined;
}

/**
 * Where the params schema uses a keyword `apiParamProblems` does not check, or checks only with
 * another kind of value, such as `properties.name.pattern`. Empty: everything is checked.
 */
export function unsupportedParamKeywords(spec: Pick<ApiMethodSpec, 'params'>): string[] {
  const out: string[] = [];
  const visit = (schema: unknown, place: string): void => {
    if (typeof schema === 'boolean') return;
    if (!isRecord(schema)) {
      out.push(place || 'params');
      return;
    }
    const at = (name: string): string => (place ? `${place}.${name}` : name);
    for (const [name, value] of Object.entries(schema)) {
      if (value === undefined || NOTES.has(name)) continue;
      if (!CHECKED.get(name)?.(value)) out.push(at(name));
      else if (name === 'properties')
        for (const [key, s] of Object.entries(value as object)) visit(s, at(`properties.${key}`));
      else if (name === 'items' || name === 'additionalProperties') visit(value, at(name));
      else if (name === 'oneOf' || name === 'anyOf')
        (value as unknown[]).forEach((s, i) => visit(s, at(`${name}[${i}]`)));
    }
  };
  visit(spec.params, '');
  return out;
}

/** `kind`: what the choice between the forms of `oneOf` / `anyOf` looks at. */
type Found = ApiParamProblem & { kind?: 'type' | 'const' };
type Path = readonly (string | number)[];

/** One more than the limit is kept, to know that there are more. */
const isFull = (out: readonly Found[]): boolean => out.length > PROBLEM_LIMIT;

function clip(text: string, length: number): string {
  if (text.length <= length) return text;
  return `${text.slice(0, length).replace(/[\uD800-\uDBFF]$/, '')}...`;
}

function placeOf(path: Path): string {
  let text = '';
  for (const s of path) {
    if (typeof s === 'number') text += `[${s}]`;
    else if (/^[\w$-]+$/.test(s)) text += text ? `.${s}` : s;
    else text += `[${JSON.stringify(s)}]`;
  }
  return text || 'the params';
}

/** A value in a message: small ones as they are, of the others only the kind. */
function show(v: unknown): string {
  if (typeof v === 'string') return JSON.stringify(clip(v, VALUE_LENGTH));
  if (v === null || typeof v === 'number' || typeof v === 'boolean') return String(v);
  return kindOf(v);
}

function kindOf(v: unknown): string {
  if (v === null || typeof v === 'number') return String(v);
  if (Array.isArray(v)) return 'an array';
  if (typeof v === 'object') return 'an object';
  return v === undefined ? 'nothing' : `a ${typeof v}`;
}

/** A value of the schema in a message. */
const showOwn = (v: unknown): string => clip(JSON.stringify(v) ?? String(v), NAME_LENGTH);

function listed(all: readonly string[], separator = ', '): string {
  const more = all.length - LIST_LENGTH;
  const text = all.slice(0, LIST_LENGTH).join(separator);
  return more > 0 ? `${text}${separator}and ${more} more` : text;
}

const TYPE_TEXT: Readonly<Record<string, string>> = {
  object: 'an object',
  array: 'an array',
  string: 'a string',
  number: 'a finite number',
  integer: 'an integer',
  boolean: 'a boolean',
  null: 'null',
};

function hasType(v: unknown, type: string): boolean {
  switch (type) {
    case 'object':
      return isRecord(v);
    case 'array':
      return Array.isArray(v);
    case 'number':
      return Number.isFinite(v);
    case 'integer':
      return Number.isInteger(v);
    case 'null':
      return v === null;
    default:
      return typeof v === type;
  }
}

/** How many keys the objects of a call have: counted once, not again for every value of an enum. */
type KeyCounts = WeakMap<object, number>;

function keyCount(v: object, counts: KeyCounts): number {
  let n = counts.get(v);
  if (n === undefined) counts.set(v, (n = Object.keys(v).length));
  return n;
}

/** `own`: from the schema; its depth limits the walk through `v`. */
function isSame(own: unknown, v: unknown, counts: KeyCounts): boolean {
  if (own === v) return true;
  if (Array.isArray(own))
    return (
      Array.isArray(v) && own.length === v.length && own.every((e, i) => isSame(e, v[i], counts))
    );
  if (!isRecord(own) || !isRecord(v)) return false;
  const keys = Object.keys(own);
  return (
    keys.length === keyCount(v, counts) &&
    keys.every((k) => Object.hasOwn(v, k) && isSame(own[k], v[k], counts))
  );
}

/** Unicode code points, as JSON Schema counts. */
function lengthOf(text: string): number {
  let n = 0;
  for (let i = 0; i < text.length; i += text.codePointAt(i)! > 0xffff ? 2 : 1) n++;
  return n;
}

function check(schema: unknown, value: unknown, path: Path, out: Found[], counts: KeyCounts): void {
  if (isFull(out)) return;
  const add = (text: string, kind?: Found['kind']): void => {
    out.push({ path: [...path], message: `${placeOf(path)} ${text}`, ...(kind && { kind }) });
  };
  if (schema === false) return add('is not allowed here');
  if (!isRecord(schema)) return;

  const type = keyword<string | string[]>(schema, 'type');
  const types = type === undefined ? null : Array.isArray(type) ? type : [type];
  if (types && !types.some((t) => hasType(value, t))) {
    // the other keywords would only repeat it
    return add(
      `must be ${types.map((t) => TYPE_TEXT[t]).join(' or ')}, not ${kindOf(value)}`,
      'type',
    );
  }

  if (keyword(schema, 'const') !== undefined && !isSame(schema['const'], value, counts))
    add(`must be ${showOwn(schema['const'])}, not ${show(value)}`, 'const');
  const values = keyword<unknown[]>(schema, 'enum');
  if (values && !values.some((v) => isSame(v, value, counts))) {
    const text = `must be one of ${listed(values.map(showOwn))}, not ${show(value)}`;
    add(text, values.length === 1 ? 'const' : undefined);
  }

  if (typeof value === 'number') checkNumber(schema, value, add);
  else if (typeof value === 'string') checkString(schema, value, add);
  else if (Array.isArray(value)) checkArray(schema, value, path, out, counts, add);
  else if (isRecord(value)) checkObject(schema, value, path, out, counts, add);

  for (const name of ['oneOf', 'anyOf'] as const) {
    const forms = keyword<unknown[]>(schema, name);
    if (forms) checkForms(name, forms, value, path, out, counts, add);
  }
}

type Add = (text: string) => void;

function checkNumber(schema: JsonSchema, value: number, add: Add): void {
  const min = keyword<number>(schema, 'minimum');
  const max = keyword<number>(schema, 'maximum');
  const above = keyword<number>(schema, 'exclusiveMinimum');
  const below = keyword<number>(schema, 'exclusiveMaximum');
  if (!Number.isFinite(value)) {
    if ([min, max, above, below].some((n) => n !== undefined))
      add(`must be a finite number, not ${value}`);
    return;
  }
  if (min !== undefined && value < min) add(`must be at least ${min}, not ${value}`);
  if (max !== undefined && value > max) add(`must be at most ${max}, not ${value}`);
  if (above !== undefined && value <= above) add(`must be greater than ${above}, not ${value}`);
  if (below !== undefined && value >= below) add(`must be less than ${below}, not ${value}`);
}

const count = (n: number, what: string): string => `${n} ${what}${n === 1 ? '' : 's'}`;

function checkString(schema: JsonSchema, value: string, add: Add): void {
  const min = keyword<number>(schema, 'minLength');
  const max = keyword<number>(schema, 'maxLength');
  if (min === undefined && max === undefined) return;
  const length = lengthOf(value);
  if (min !== undefined && length < min)
    add(`must have at least ${count(min, 'character')}, not ${length}`);
  if (max !== undefined && length > max)
    add(`must have at most ${count(max, 'character')}, not ${length}`);
}

function checkArray(
  schema: JsonSchema,
  value: readonly unknown[],
  path: Path,
  out: Found[],
  counts: KeyCounts,
  add: Add,
): void {
  const min = keyword<number>(schema, 'minItems');
  const max = keyword<number>(schema, 'maxItems');
  if (min !== undefined && value.length < min)
    add(`must have at least ${count(min, 'item')}, not ${value.length}`);
  // the schema has set a limit: the entries of a list beyond it are not walked
  if (max !== undefined && value.length > max)
    return add(`must have at most ${count(max, 'item')}, not ${value.length}`);
  const items = keyword(schema, 'items') ?? true;
  for (let i = 0; i < value.length && !isFull(out); i++) {
    const at = [...path, i];
    if (value[i] === undefined)
      out.push({ path: at, message: `${placeOf(at)} is an empty place in the array` });
    else check(items, value[i], at, out, counts);
  }
}

function checkObject(
  schema: JsonSchema,
  value: Readonly<Record<string, unknown>>,
  path: Path,
  out: Found[],
  counts: KeyCounts,
  add: Add,
): void {
  // a field that is undefined is not there: JSON has no undefined
  const has = (k: string): boolean => Object.hasOwn(value, k) && value[k] !== undefined;
  const least = keyword<number>(schema, 'minProperties');
  if (least !== undefined) {
    const n = Object.keys(value).filter(has).length;
    if (n < least) add(`must have at least ${count(least, 'field')}, not ${n}`);
  }
  for (const name of keyword<string[]>(schema, 'required') ?? []) {
    if (has(name)) continue;
    const at = [...path, name];
    out.push({ path: at, message: `${placeOf(at)} is required` });
  }
  const props = keyword<Record<string, unknown>>(schema, 'properties') ?? {};
  const others = keyword(schema, 'additionalProperties');
  if (others === undefined && Object.keys(props).length === 0) return;
  for (const key of Object.keys(value)) {
    if (isFull(out)) return;
    if (Object.hasOwn(props, key)) {
      if (has(key)) check(props[key], value[key], [...path, key], out, counts);
    } else if (others === false) {
      const at = [...path, clip(key, NAME_LENGTH)];
      const known = Object.keys(props);
      const hint =
        known.length > 0 ? `the known ones here: ${listed(known)}` : 'none is known here';
      out.push({ path: at, message: `unknown param ${placeOf(at)}; ${hint}` });
    } else if (others !== undefined && has(key)) {
      check(others, value[key], [...path, clip(key, NAME_LENGTH)], out, counts);
    }
  }
}

/** How a message tells one form of `oneOf` from another. */
function formName(form: unknown, i: number): string {
  if (!isRecord(form)) return `${i + 1}`;
  const names = keyword<string[]>(form, 'required') ?? [];
  if (typeof form['title'] === 'string') return `${i + 1} (${form['title']})`;
  return names.length > 0 ? `${i + 1} (with ${listed(names)})` : `${i + 1}`;
}

function checkForms(
  name: 'oneOf' | 'anyOf',
  forms: readonly unknown[],
  value: unknown,
  path: Path,
  out: Found[],
  counts: KeyCounts,
  add: Add,
): void {
  const found = forms.map((form) => {
    const problems: Found[] = [];
    check(form, value, path, problems, counts);
    return problems;
  });
  const matching = forms.flatMap((form, i) => (found[i]!.length === 0 ? [formName(form, i)] : []));
  if (matching.length > 1 && name === 'oneOf')
    add(`must match only one of ${forms.length} forms, not several: ${listed(matching)}`);
  if (matching.length > 0) return;

  // a wrong type, or a wrong constant such as `op: "move"`, means that another form was meant
  const isOtherForm = (p: Found): boolean =>
    (p.kind === 'type' && p.path.length === path.length) ||
    (p.kind === 'const' && p.path.length <= path.length + 1);
  const meant = found.filter((problems) => !problems.some(isOtherForm));
  if (meant.length === 1) {
    for (const p of meant[0]!) if (!isFull(out)) out.push(p);
    return;
  }
  const why = found.map((problems, i) => {
    const first = problems.find(isOtherForm) ?? problems[0]!;
    return `(${i + 1}) ${clip(first.message, 200)}`;
  });
  add(
    `must match ${name === 'oneOf' ? 'exactly' : 'at least'} one of ${count(forms.length, 'form')}: ${listed(why, '; ')}`,
  );
}

/**
 * What is wrong with the params, by the method's schema; empty when nothing is. No params (undefined
 * or null) are checked as `{}`. Of more than 100 problems the first 100 are given, and a last one
 * that says so. A keyword named by `unsupportedParamKeywords` is not checked.
 */
export function apiParamProblems(
  spec: Pick<ApiMethodSpec, 'params'>,
  params: unknown,
): ApiParamProblem[] {
  const found: Found[] = [];
  check(spec.params, params ?? {}, [], found, new WeakMap());
  const problems = found.slice(0, PROBLEM_LIMIT).map(({ path, message }) => ({ path, message }));
  if (found.length > PROBLEM_LIMIT)
    problems.push({ path: [], message: `there are more problems than these ${PROBLEM_LIMIT}` });
  return problems;
}
