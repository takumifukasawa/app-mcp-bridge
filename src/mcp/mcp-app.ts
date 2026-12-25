/**
 * What the MCP side needs from an app: plain data, and a connection it can call. How the connection
 * reaches the app (the local socket: bridge.ts; HTTP; in-process) is not its business.
 */
import type { ApiHello, ApiMethodSpec } from '../contract/contract.js';

/** What the MCP side reads of a method (its route is the app's business). */
export type McpMethod = Pick<
  ApiMethodSpec<string, string>,
  'name' | 'summary' | 'traits' | 'params' | 'resultKind'
>;

export type McpApp = {
  /** The MCP server's name. */
  readonly serverName: string;
  readonly serverVersion: string;
  /** The app's name in texts. */
  readonly displayName: string;
  /** The methods this build knows (a newer app may list more). */
  readonly catalogue: readonly McpMethod[];
  /** Methods that are not tools, such as the connection's hello. */
  readonly notTools?: readonly string[];
  /** Notes for tool users, appended to a method's summary. */
  readonly toolNotes?: Readonly<Record<string, string>>;
  /** The app's own closing line for a refusal, by its data; null = the general one. */
  readonly refusalHint?: (data: Readonly<Record<string, unknown>>) => string | null;
  /** A method that reads the state again, named when a write may or may not have run. */
  readonly rereadMethod?: string;
  /**
   * Adds the tool `choose_app`: with several instances running that no folder tells apart, the
   * client chooses one. Needs a connection with `chooseApp` and `pin`. Give the writes a precondition (what
   * the client has read) too: the choice holds for every conversation that shares the server.
   */
  readonly chooseTool?: boolean;
};

/** How a `choose_app` call ended. */
export type ChooseOutcome = {
  /** Whether calls go to another app now, or to none (then with a `code`). */
  readonly changed: boolean;
  /** The error code of a call that failed. */
  readonly code?: string;
  readonly text: string;
};

/** Rejects with `createRpcError` errors for the app's refusals. */
export type McpConnection = {
  /** The app's method list; rejects when no app answers. */
  hello(): Promise<ApiHello>;
  call(method: string, params?: unknown): Promise<unknown>;
  close(): void;
  /**
   * Make every later call go to the instance with this pid (`McpApp.chooseTool`). `instance` is
   * what the client sent, of any type: refuse what is no pid of a running app, with the list.
   */
  chooseApp?(instance: unknown): Promise<ChooseOutcome>;
  /**
   * The connection for one request: refuses, instead of moving on, once another app is chosen.
   * `signal` is aborted when the client no longer waits: a refusal then tells it nothing.
   */
  pin?(signal?: AbortSignal): Pick<McpConnection, 'hello' | 'call'>;
};
