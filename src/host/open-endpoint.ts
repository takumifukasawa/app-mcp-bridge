/**
 * Opening the endpoint of a running app: clean up after crashed instances, listen, then write the
 * discovery file; and the way back. Separate from the router, which works without it. The app calls
 * `closeOpenedEndpoint` when it quits and `closeOpenedEndpointSync` when the process exits.
 */
import type { ApiCallLog } from './call-log.js';
import {
  apiSocketPath,
  createApiToken,
  discoveryDir,
  DISCOVERY_VERSION,
  removeApiInstance,
  writeApiInstance,
  type ApiInstance,
} from './discovery.js';
import {
  removeSocketFileSync,
  startApiEndpoint,
  stopApiEndpoint,
  type ApiEndpoint,
} from './endpoint.js';
import type { ApiAppIdentity } from './identity.js';
import { removeApiLeftovers } from './leftovers.js';

/** What the app tells about itself in its discovery file. */
export type ApiInstanceInfo = Pick<
  ApiInstance,
  'projectRoot' | 'worktreeRoot' | 'label' | 'appVersion' | 'apiVersion' | 'mode'
>;

export type OpenApiEndpointOptions = {
  identity: ApiAppIdentity;
  hello: () => unknown;
  dispatch: (method: string, params: unknown) => Promise<unknown>;
  audit?: ApiCallLog;
  /** Read once the endpoint listens. */
  describe: () => ApiInstanceInfo;
  log: (line: string) => void;
  /** Default: the app's per-user discovery directory. */
  dir?: string;
};

export type OpenedEndpoint = {
  readonly socket: string;
  /** The discovery file once it is written; null when the endpoint failed (logged) or closed. */
  opened: Promise<string | null>;
  endpoint: ApiEndpoint | null;
  file: string | null;
  closing: boolean;
  /** Why it failed, once `opened` resolved to null for that reason. */
  failure?: string;
  /** Set once it is being closed; resolves when nothing listens any more. */
  stopped?: Promise<void>;
};

export function openApiEndpoint(o: OpenApiEndpointOptions): OpenedEndpoint {
  const { identity, log } = o;
  const self = process.pid;
  const token = createApiToken();
  const socket = apiSocketPath(identity, self);
  const dir = o.dir ?? discoveryDir(identity);

  const state: OpenedEndpoint = {
    socket,
    opened: Promise.resolve(null),
    endpoint: null,
    file: null,
    closing: false,
  };

  // housekeeping first: files / sockets of crashed instances; best effort, never fatal.
  // Then listen: a path that cannot be prepared rejects here (endpoint off, the app goes on).
  const open = async (): Promise<string | null> => {
    await removeApiLeftovers(identity, { dir, log });
    try {
      const ep = await startApiEndpoint({
        path: socket,
        token,
        helloMethod: identity.helloMethod,
        hello: o.hello,
        dispatch: o.dispatch,
        log,
        ...(o.audit ? { audit: o.audit } : {}),
      });
      if (state.closing) {
        await stopApiEndpoint(ep);
        return null;
      }
      state.endpoint = ep;
      state.file = writeApiInstance(dir, {
        kind: identity.discoveryKind,
        version: DISCOVERY_VERSION,
        pid: self,
        socket,
        token,
        ...o.describe(),
        startedAt: Date.now(),
      });
      // never the token: only where the instance is described
      log(`[api] listening (discovery ${state.file})`);
      return state.file;
    } catch (e) {
      state.failure = e instanceof Error ? e.message : String(e);
      log(`[api] endpoint failed to start: ${String(e)}`);
      return null;
    }
  };
  state.opened = open();
  return state;
}

/**
 * The app quits: take the discovery file away, stop listening. Resolves when nothing listens any
 * more, also when the endpoint was still opening.
 */
export function closeOpenedEndpoint(s: OpenedEndpoint): Promise<void> {
  s.closing = true;
  if (s.file) removeApiInstance(s.file);
  s.file = null;
  const ep = s.endpoint;
  s.endpoint = null;
  // still opening: `openApiEndpoint` sees `closing` and stops it before `opened` resolves
  s.stopped ??= ep ? stopApiEndpoint(ep) : s.opened.then(() => {});
  return s.stopped;
}

/** Synchronous last-resort cleanup (process `exit`). */
export function closeOpenedEndpointSync(s: OpenedEndpoint): void {
  if (s.file) removeApiInstance(s.file);
  s.file = null;
  removeSocketFileSync(s.socket);
}
