/**
 * The contract between an app and its clients: what a method declares, the error body and the
 * call / reply pair, shared by main (endpoint, router), the windows (handler registries) and the
 * MCP side. Nothing here knows an app: it names its windows (method targets) and adds its own error
 * codes and effects in its own file. Pure TypeScript: no Node, no DOM.
 *
 * Wire: JSON-RPC 2.0, one JSON value per line (NDJSON), over a local socket main owns. The stable
 * error code is `error.data.code`; `error.code` is the JSON-RPC number (`rpcCodeFor`). Between main
 * and a window the call travels as an `ApiCall` / `ApiReply` pair over the app's own IPC.
 */

/**
 * The error codes the package itself answers with, including the transport-level ones: `parse` (not JSON), `invalidRequest` (not a JSON-RPC request),
 * `unauthorized` (no successful hello, or a wrong token) and `internal` (a handler failed in an
 * unexpected way). `conflict` is only answered by an app that uses `createApiConflict`. An app adds
 * its own beside them (any other string).
 */
export const API_BASE_ERROR_CODES = [
  'busy',
  'invalid',
  'conflict',
  'disabled',
  'unknownMethod',
  'timeout',
  'unauthorized',
  'parse',
  'invalidRequest',
  'internal',
] as const;
export type ApiBaseErrorCode = (typeof API_BASE_ERROR_CODES)[number];

/** The target of a method main itself answers; every other target is the role of an app window. */
export const API_MAIN_TARGET = 'main';

/**
 * What a method does beyond answering. The router's policy refuses methods by these names, so a
 * new method is covered by what it declares and not by someone remembering to list it.
 * - `live`: changes what the app shows or plays at once.
 * - `file`: the call writes or exports files. Not temp files (a capture's PNG), and not the
 *   autosave that later stores an edited document.
 * - `external`: sends data to an outside service or costs money.
 *
 * An app adds its own beside them (any other string): it passes the union as the `Effect` type of
 * its method specs and the whole list to `apiMethodPolicyFromEnv`.
 */
export const API_BASE_METHOD_EFFECTS = ['live', 'file', 'external'] as const;
export type ApiBaseMethodEffect = (typeof API_BASE_METHOD_EFFECTS)[number];

/**
 * What takes a write back: `app` = one step of the app's normal undo; `own` = a separate
 * history with an undo of its own; `none` = nothing does.
 */
export type ApiMethodUndo = 'app' | 'own' | 'none';

/**
 * What a method does, declared from what its handler really does. `dynamic`: it depends on the
 * arguments; the declaration is then the worst case, and the handler keeps its own refusals.
 */
export type ApiMethodTraits<Effect extends string = ApiBaseMethodEffect> =
  | {
      readonly access: 'read';
      /** Only `external` makes sense on a read. */
      readonly effects?: readonly Effect[];
    }
  | {
      readonly access: 'write';
      readonly undo: ApiMethodUndo;
      readonly effects: readonly Effect[];
      readonly dynamic?: true;
    };

/**
 * A JSON Schema object. Descriptive: handlers validate their own params, unless the app has them
 * checked (`apiParamProblems`, or `checkParams` of the router).
 */
export type JsonSchema = { readonly [key: string]: unknown };

export const API_IMAGE_MIME_TYPES = ['image/jpeg', 'image/png'] as const;

/** A picture inside a result, as its `image` field (see `ApiMethodSpec.resultKind`). */
export type ApiImage = {
  /** Base64, without a `data:` prefix. */
  readonly data: string;
  readonly mimeType: (typeof API_IMAGE_MIME_TYPES)[number];
};

/**
 * One method of the public catalogue: its route and the schemas of params / result. The hello
 * lists `name` + a hash of the schemas, so clients notice a changed method without a version bump.
 */
export type ApiMethodSpec<
  Target extends string = string,
  Effect extends string = ApiBaseMethodEffect,
> = {
  readonly name: string;
  /** `main`, or the role of the window that answers. */
  readonly target: Target;
  /** What it does: the method policy and the MCP annotations read it. */
  readonly traits: ApiMethodTraits<Effect>;
  readonly summary: string;
  readonly params: JsonSchema;
  readonly result: JsonSchema;
  /**
   * `image`: the result is a picture, given as `image` (an `ApiImage`: JPEG or PNG), `png` (base64)
   * or `path` (a PNG file), beside other fields; the first of these present is used. The MCP side
   * returns it as image content. Not part of the schema hash.
   */
  readonly resultKind?: 'image';
  /** How long main waits for the window's answer (default `API_CALL_TIMEOUT_MS`). */
  readonly timeoutMs?: number;
};

/** The catalogue as a lookup table; a duplicate name is a programming error (throws). */
export function methodTable<Spec extends ApiMethodSpec<string, string>>(
  methods: readonly Spec[],
): ReadonlyMap<string, Spec> {
  const table = new Map<string, Spec>();
  for (const m of methods) {
    if (table.has(m.name)) throw new Error(`API method ${m.name} declared twice`);
    table.set(m.name, m);
  }
  return table;
}

/** The hello's answer: the app, its API version and every public method. */
export type ApiHello<Name extends string = string, Mode extends string = string> = {
  app: { name: Name; version: string; mode: Mode };
  apiVersion: number;
  methods: { name: string; hash: string }[];
};

/** Default wait for a window's answer to one call. */
export const API_CALL_TIMEOUT_MS = 10_000;

export type ApiErrorBody<Code extends string = string> = {
  code: Code;
  message: string;
  /** Extra fields beside `code` in `error.data` (`path` for `invalid`, `reason` for `disabled`). */
  data?: Record<string, unknown>;
};

/** main -> window: run `method` (a window handler); answered by an `ApiReply` with the same id. */
export type ApiCall = { id: number; method: string; params: unknown };

/** window -> main: the answer to one `ApiCall`. */
export type ApiReply =
  { id: number; ok: true; result: unknown } | { id: number; ok: false; error: ApiErrorBody };

export type ApiError<Code extends string = string> = Error & {
  readonly apiError: ApiErrorBody<Code>;
};

/** An Error that carries a stable code; handlers throw it, the dispatcher turns it into the reply. */
export function createApiError<Code extends string = ApiBaseErrorCode>(
  code: Code,
  message: string,
  data?: Record<string, unknown>,
): ApiError<Code> {
  const body: ApiErrorBody<Code> = data ? { code, message, data } : { code, message };
  return Object.assign(new Error(message), { apiError: body });
}

/** `codes`: the only codes accepted (default: any). */
export function isApiError(e: unknown, codes?: readonly string[]): e is ApiError {
  if (typeof e !== 'object' || e === null || !('apiError' in e)) return false;
  return isApiErrorBody((e as { apiError: unknown }).apiError, codes);
}

function isApiErrorBody(v: unknown, codes?: readonly string[]): v is ApiErrorBody {
  if (typeof v !== 'object' || v === null) return false;
  const b = v as Record<string, unknown>;
  return (
    typeof b['code'] === 'string' &&
    (codes === undefined || codes.includes(b['code'])) &&
    typeof b['message'] === 'string' &&
    (b['data'] === undefined || (typeof b['data'] === 'object' && b['data'] !== null))
  );
}

/** Any thrown value -> the error body sent back (`internal` for anything without a code). */
export function toApiErrorBody(e: unknown, codes?: readonly string[]): ApiErrorBody {
  if (isApiError(e, codes)) return e.apiError;
  const message = e instanceof Error ? e.message : String(e);
  return { code: 'internal', message };
}

export function isApiCall(v: unknown): v is ApiCall {
  if (typeof v !== 'object' || v === null) return false;
  const c = v as Record<string, unknown>;
  return Number.isSafeInteger(c['id']) && typeof c['method'] === 'string';
}

/** `codes`: the only error codes accepted (default: any). */
export function isApiReply(v: unknown, codes?: readonly string[]): v is ApiReply {
  if (typeof v !== 'object' || v === null) return false;
  const r = v as Record<string, unknown>;
  if (!Number.isSafeInteger(r['id'])) return false;
  if (r['ok'] === true) return true;
  return r['ok'] === false && isApiErrorBody(r['error'], codes);
}

/** The JSON-RPC 2.0 `error.code` number for a stable code. */
export function rpcCodeFor(code: string): number {
  switch (code) {
    case 'parse':
      return -32700;
    case 'invalidRequest':
      return -32600;
    case 'unknownMethod':
      return -32601;
    case 'invalid':
      return -32602;
    case 'internal':
      return -32603;
    case 'unauthorized':
      return -32001;
    default:
      return -32000;
  }
}
