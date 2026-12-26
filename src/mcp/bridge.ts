/**
 * The connection over the app's local socket (one implementation of `McpConnection`): finds the
 * instance (instance.ts), connects (client.ts), keeps the connection and reconnects once when the
 * app went away. Shared by the MCP server and `--call`. Never launches the app.
 */
import { discoveryDir, listApiInstances } from '../host/discovery.js';
import type { ApiAppIdentity } from '../host/identity.js';
import type { ApiHello } from '../contract/contract.js';
import {
  callRpc,
  closeRpc,
  connectInstance,
  createRpcError,
  isRpcError,
  type RpcClient,
} from './client.js';
import {
  chooseApp,
  connectToChosen,
  createAppChoice,
  cutOffError,
  epochOf,
  noteUsed,
  notSentError,
  refuseUntoldMove,
  staleError,
  undecidedMessage,
  type AppChoice,
  type Request,
} from './choose.js';
import { chooseInstance } from './instance.js';
import type { McpApp, McpConnection, McpMethod } from './mcp-app.js';

export type Bridge = {
  readonly identity: ApiAppIdentity;
  readonly app: BridgeApp;
  readonly cwd: string;
  readonly instance: string | undefined;
  readonly dir: string;
  client: RpcClient | null;
  /** The connect in flight: concurrent first calls share it (one socket, one hello). */
  connecting: Promise<RpcClient> | null;
  /** Only for an app with `chooseTool`. */
  readonly choice?: AppChoice;
};

/** What the bridge reads of the app's MCP data: which methods may be resent, what to re-read. */
export type BridgeApp = Pick<McpApp, 'catalogue' | 'rereadMethod' | 'chooseTool'>;

export function createBridge(opts: {
  identity: ApiAppIdentity;
  app: BridgeApp;
  cwd?: string;
  instance?: string | undefined;
  env?: Readonly<Record<string, string | undefined>>;
}): Bridge {
  return {
    identity: opts.identity,
    app: opts.app,
    cwd: opts.cwd ?? process.cwd(),
    instance: opts.instance,
    dir: discoveryDir(opts.identity, opts.env ?? process.env),
    client: null,
    connecting: null,
    ...(opts.app.chooseTool ? { choice: createAppChoice() } : {}),
  };
}

/** The live instances (stale files are ignored, not pruned: the app owns them). */
export const liveInstances = (b: Bridge) => listApiInstances(b.identity, b.dir);

/**
 * Choose an instance and connect. An instance whose socket does not answer (a crashed app whose
 * pid was reused, a file left behind) is skipped and the next matching one is tried. An app the
 * client chose is the only one tried.
 */
async function connectChosen(b: Bridge): Promise<RpcClient> {
  if (b.choice?.chosen) return connectToChosen(b, b.choice.chosen);
  const failed: string[] = [];
  let rest = liveInstances(b);
  for (;;) {
    const choice = chooseInstance(b.identity, rest, { cwd: b.cwd, instance: b.instance });
    if (!choice.ok) {
      if (b.choice && b.instance === undefined && rest.length > 0)
        throw createRpcError('chooseApp', [undecidedMessage(b, rest), ...failed].join('\n'));
      throw createRpcError(
        'noInstance',
        failed.length > 0
          ? `Cannot reach any matching app:\n${failed.join('\n')}\nStart one with \`${b.identity.startCommand}\` (stale discovery files are cleaned by the app).`
          : choice.message,
      );
    }
    try {
      return await connectInstance(choice.instance, b.identity.helloMethod);
    } catch (e) {
      if (isRpcError(e)) throw e;
      failed.push(
        `  pid ${choice.instance.pid}: socket does not answer (${(e as Error).message}); skipped`,
      );
      rest = rest.filter((i) => i.pid !== choice.instance.pid);
    }
  }
}

function ensure(b: Bridge): Promise<RpcClient> {
  if (b.client && !b.client.closed) return Promise.resolve(b.client);
  if (b.connecting) return b.connecting;
  const chosen = b.choice?.chosen;
  const p = connectChosen(b).then(
    (c) => {
      if (chosen !== b.choice?.chosen) {
        closeRpc(c);
        throw notSentError();
      }
      if (b.choice && !chosen) noteUsed(b.choice, c.instance!);
      b.client = c;
      b.connecting = null;
      return c;
    },
    (e) => {
      if (chosen !== b.choice?.chosen) throw notSentError();
      b.connecting = null;
      throw e;
    },
  );
  b.connecting = p;
  return p;
}

/** `ensure` for a request that began at `epoch`: rejects once another app was chosen, or used. */
async function ensureAt(b: Bridge, epoch: number): Promise<RpcClient> {
  if (epoch !== epochOf(b)) throw staleError(b);
  const c = await ensure(b);
  if (epoch !== epochOf(b)) throw staleError(b);
  return c;
}

/** The hello of the chosen app (connects when needed). */
export async function bridgeHello(b: Bridge, epoch = epochOf(b)): Promise<ApiHello> {
  const c = await ensureAt(b, epoch);
  return c.hello!;
}

const recover = (app: ApiAppIdentity) =>
  `The app went away during the call (restarted?). Check it is running (\`${app.startCommand}\`) and retry the call.`;

/**
 * Methods the catalogue declares as reads (`traits.access`): running one twice is harmless, so
 * it may be resent after a drop. A method the catalogue does not know counts as a write.
 */
export const isReadOnlyMethod = (catalogue: readonly McpMethod[], method: string): boolean =>
  catalogue.some((m) => m.name === method && m.traits.access === 'read');

const maybeRan = (app: BridgeApp, method: string) =>
  createRpcError(
    'connectionLost',
    `The connection to the app dropped while \`${method}\` was in flight: it may or may not have run. ` +
      `Re-read the state${app.rereadMethod ? ` (e.g. \`${app.rereadMethod}\`)` : ''} before retrying. The next call reconnects.`,
  );

/**
 * A call. When the connection died it reconnects within the call and resends only if the request
 * was never written (`notSent`) or the method is read-only; otherwise a call that may have run
 * fails instead of running twice. A call never moves on to an app chosen after the request began.
 */
export async function bridgeCall(
  b: Bridge,
  method: string,
  params?: unknown,
  request: Request = { epoch: epochOf(b) },
): Promise<unknown> {
  const chosen = b.choice?.chosen;
  let c = await ensureAt(b, request.epoch);
  refuseUntoldMove(b, request);
  try {
    return await callRpc(c, method, params);
  } catch (e) {
    if (!c.closed) throw e; // an app error: not a connection problem
    if (chosen !== b.choice?.chosen) throw cutOffError(b, method, c.instance?.pid);
    if (b.client === c) b.client = null;
    const notSent = isRpcError(e) && e.code === 'notSent';
    if (!notSent && !isReadOnlyMethod(b.app.catalogue, method)) throw maybeRan(b.app, method);
    try {
      c = await ensureAt(b, request.epoch);
      refuseUntoldMove(b, request);
      return await callRpc(c, method, params);
    } catch (e2) {
      if (chosen !== b.choice?.chosen)
        throw c.closed ? cutOffError(b, method, c.instance?.pid) : e2;
      if (b.client === c && c.closed) b.client = null;
      if (isRpcError(e2) && (e2.code === 'chooseApp' || (chosen && e2.code === 'noInstance')))
        throw e2;
      if (isRpcError(e2) && (e2.code === 'noInstance' || c.closed)) {
        throw createRpcError(e2.code, `${e2.message}\n${recover(b.identity)}`, e2.data);
      }
      throw e2;
    }
  }
}

export function closeBridge(b: Bridge): void {
  if (b.client) closeRpc(b.client);
  b.client = null;
  b.connecting = null;
}

/** The bridge as the MCP server's connection. */
export const bridgeConnection = (b: Bridge): McpConnection => ({
  hello: () => bridgeHello(b),
  call: (method, params) => bridgeCall(b, method, params),
  close: () => closeBridge(b),
  ...(b.choice ? choosing(b, b.choice) : {}),
});

const choosing = (b: Bridge, choice: AppChoice): Pick<McpConnection, 'chooseApp' | 'pin'> => ({
  chooseApp: (instance) => chooseApp(b, choice, instance, () => ensure(b)),
  pin: (signal) => {
    const epoch = epochOf(b);
    return {
      hello: () => bridgeHello(b, epoch),
      call: (method, params) => bridgeCall(b, method, params, { epoch, signal }),
    };
  },
});
