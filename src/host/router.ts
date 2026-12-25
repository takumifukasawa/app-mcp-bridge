/**
 * The routing table: every public method has a target (`main` or the role of a window, from the
 * app's catalogue). Window methods go to `callWindow` (window-bridge.ts); main methods run the
 * handler registered here. The hello's method list (name + schema hash) comes from the same table.
 * It works without the endpoint: main itself can call `routeApiCall`.
 */
import { createHash } from 'node:crypto';
import {
  API_MAIN_TARGET,
  createApiError,
  methodTable,
  type ApiHello,
  type ApiMethodSpec,
} from '../contract/contract.js';
import { apiParamProblems, unsupportedParamKeywords } from '../contract/params.js';
import type { ApiAppIdentity } from './identity.js';

export type MainApiHandler = (params: unknown) => unknown;

/** The method effects refused for every caller of the router. Default: none. */
export type ApiMethodPolicy<Effect extends string = string> = {
  readonly refuse: readonly Effect[];
};

export const DEFAULT_API_METHOD_POLICY: ApiMethodPolicy<never> = { refuse: [] };

/**
 * The policy from the app's `env.refuse` variable, a comma-separated list such as `live,external`.
 * `effects`: every effect the app's methods declare (`API_BASE_METHOD_EFFECTS` plus its own). A name
 * outside that list is ignored, so an effect left out of it cannot be refused.
 */
export function apiMethodPolicyFromEnv<Effect extends string>(
  app: Pick<ApiAppIdentity, 'env'>,
  env: Readonly<Record<string, string | undefined>>,
  effects: readonly Effect[],
): ApiMethodPolicy<Effect> {
  const names = (env[app.env.refuse] ?? '').split(',').map((n) => n.trim());
  return { refuse: effects.filter((e) => names.includes(e)) };
}

/** The `disabled` reason of a refused method. */
export type MethodRefusalText = (method: string, effect: string) => string;

const DEFAULT_REFUSAL_TEXT: MethodRefusalText = (method, effect) =>
  `refused from the API by the method policy: ${method} has effect ${effect}`;

/**
 * Why the policy refuses `spec` (the `disabled` reason), else null. A `dynamic` method declares its
 * worst case, so it is refused as a whole.
 */
export function methodRefusal(
  spec: ApiMethodSpec<string, string>,
  policy: ApiMethodPolicy,
  text: MethodRefusalText = DEFAULT_REFUSAL_TEXT,
): string | null {
  const hit = spec.traits.effects?.find((e) => policy.refuse.includes(e));
  return hit === undefined ? null : text(spec.name, hit);
}

/**
 * `Role`: the app's window roles (the method targets besides `main`). `Effect`: the effects its
 * methods declare; the policy can name no other.
 */
export type ApiRouterDeps<Role extends string, Effect extends string = string> = {
  methods: readonly ApiMethodSpec<Role | typeof API_MAIN_TARGET, Effect>[];
  /** Default `DEFAULT_API_METHOD_POLICY` (nothing refused). */
  policy?: ApiMethodPolicy<NoInfer<Effect>>;
  /** The app's wording of a refusal (default: a plain one). */
  refusalText?: MethodRefusalText;
  /**
   * Check the params of every call against the method's schema and refuse a wrong one with
   * `invalid`, before it reaches a handler. A schema with a keyword that is not checked
   * (`unsupportedParamKeywords`) then throws at `createApiRouter`. Default: only unknown names are
   * refused.
   */
  checkParams?: boolean;
  callWindow: (role: Role, method: string, params: unknown, timeoutMs?: number) => Promise<unknown>;
};

export type ApiRouter<Role extends string> = {
  readonly table: ReadonlyMap<string, ApiMethodSpec<Role | typeof API_MAIN_TARGET, string>>;
  readonly main: Map<string, MainApiHandler>;
  readonly callWindow: ApiRouterDeps<Role>['callWindow'];
  readonly policy: ApiMethodPolicy;
  readonly refusalText: MethodRefusalText;
  readonly checkParams?: boolean;
};

export function createApiRouter<Role extends string, Effect extends string = string>(
  deps: ApiRouterDeps<Role, Effect>,
): ApiRouter<Role> {
  const table = methodTable(deps.methods);
  if (deps.checkParams) assertCheckable(deps.methods);
  return {
    table,
    main: new Map(),
    callWindow: deps.callWindow,
    policy: deps.policy ?? DEFAULT_API_METHOD_POLICY,
    refusalText: deps.refusalText ?? DEFAULT_REFUSAL_TEXT,
    checkParams: deps.checkParams ?? false,
  };
}

function assertCheckable(methods: readonly Pick<ApiMethodSpec, 'name' | 'params'>[]): void {
  const bad = methods.flatMap((m) => {
    const places = unsupportedParamKeywords(m);
    return places.length > 0 ? [`${m.name} (${places.join(', ')})`] : [];
  });
  if (bad.length > 0)
    throw new Error(`checkParams cannot check these keywords of params schemas: ${bad.join('; ')}`);
}

/** Register the handler of a `target: 'main'` method of the catalogue. */
export function registerMainApiHandler<Role extends string>(
  r: ApiRouter<Role>,
  name: string,
  fn: MainApiHandler,
): void {
  const spec = r.table.get(name);
  if (!spec) throw new Error(`API method ${name} is not in the catalogue`);
  if (spec.target !== API_MAIN_TARGET)
    throw new Error(`API method ${name} is routed to ${spec.target}`);
  if (r.main.has(name)) throw new Error(`API method ${name} registered twice`);
  r.main.set(name, fn);
}

/**
 * The first key of `params` the method's schema does not list, when the schema says
 * `additionalProperties: false` (a typo like `afterseq` must not be a silent no-op).
 */
export function unknownParamKey(
  spec: Pick<ApiMethodSpec, 'params'>,
  params: unknown,
): string | null {
  const schema = spec.params as { additionalProperties?: unknown; properties?: unknown };
  if (schema.additionalProperties !== false) return null;
  if (typeof params !== 'object' || params === null || Array.isArray(params)) return null;
  const known =
    typeof schema.properties === 'object' && schema.properties !== null ? schema.properties : {};
  return Object.keys(params).find((k) => !Object.hasOwn(known, k)) ?? null;
}

function refuseParamProblems(spec: Pick<ApiMethodSpec, 'params'>, params: unknown): void {
  const problems = apiParamProblems(spec, params);
  const first = problems[0];
  if (!first) return;
  const more = problems.length > 1 ? ' (`paramProblems` lists more)' : '';
  const data = { path: first.path, paramProblems: problems };
  throw createApiError('invalid', `${first.message}${more}`, data);
}

/** Run one public method where its route says; rejects with ApiErrors. */
export async function routeApiCall<Role extends string>(
  r: ApiRouter<Role>,
  method: string,
  params: unknown,
): Promise<unknown> {
  const spec = r.table.get(method);
  if (!spec) throw createApiError('unknownMethod', `unknown method ${method}`);
  if (r.checkParams) {
    refuseParamProblems(spec, params);
  } else {
    const extra = unknownParamKey(spec, params);
    if (extra !== null)
      throw createApiError('invalid', `unknown param ${extra}`, { path: [extra] });
  }
  const refused = methodRefusal(spec, r.policy, r.refusalText);
  if (refused !== null) throw createApiError('disabled', refused, { reason: refused });
  if (spec.target === API_MAIN_TARGET) {
    const fn = r.main.get(method);
    if (!fn) throw createApiError('unknownMethod', `method ${method} has no handler in main`);
    return fn(params);
  }
  return r.callWindow(spec.target as Role, method, params, spec.timeoutMs);
}

/** JSON with sorted object keys (stable across key order in the source). */
export function stableJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stableJson).join(',')}]`;
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o)
      .sort()
      .filter((k) => o[k] !== undefined)
      .map((k) => `${JSON.stringify(k)}:${stableJson(o[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(v);
}

/** Hash of a method's params / result schemas (what the hello lists). */
export function schemaHash(spec: Pick<ApiMethodSpec, 'params' | 'result'>): string {
  return createHash('sha256')
    .update(stableJson({ params: spec.params, result: spec.result }))
    .digest('hex')
    .slice(0, 16);
}

/** The hello's method list. */
export function methodList<Role extends string>(
  r: ApiRouter<Role>,
): { name: string; hash: string }[] {
  return [...r.table.values()].map((m) => ({ name: m.name, hash: schemaHash(m) }));
}

/** The hello's answer (the session sends it once the token matched). */
export function helloOf<Role extends string, Name extends string, Mode extends string>(
  r: ApiRouter<Role>,
  app: { name: Name; version: string; mode: Mode; apiVersion: number },
): ApiHello<Name, Mode> {
  return {
    app: { name: app.name, version: app.version, mode: app.mode },
    apiVersion: app.apiVersion,
    methods: methodList(r),
  };
}
