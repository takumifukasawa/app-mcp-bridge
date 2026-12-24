/**
 * An endpoint the app turns on and off while it runs, for example from a user setting. One switch
 * per app process: the socket path is the same for every endpoint of a process, so one opened
 * before the last one is closed would lose its socket. The changes therefore run one after the other.
 */
import { createApiError } from '../contract/contract.js';
import { removeApiInstance } from './discovery.js';
import { removeSocketFileSync } from './endpoint.js';
import {
  closeOpenedEndpoint,
  openApiEndpoint,
  type OpenApiEndpointOptions,
  type OpenedEndpoint,
} from './open-endpoint.js';

export type EndpointSwitchState = {
  listening: boolean;
  /** Why it does not listen although it was turned on, else null. */
  problem: string | null;
  /**
   * A discovery file that could not be removed, else null. Nothing listens at the socket it names;
   * turning off again tries once more.
   */
  leftFile: string | null;
};

export type EndpointSwitch = {
  /** The state after the last change asked for so far. */
  settled: Promise<EndpointSwitchState>;
  /** The rest is the switch's own. */
  readonly options: OpenApiEndpointOptions;
  wanted: boolean;
  opened: OpenedEndpoint | null;
  leftFile: string | null;
};

/** Starts turned off. */
export function createEndpointSwitch(o: OpenApiEndpointOptions): EndpointSwitch {
  const refuseWhenOff = (): void => {
    if (!s.wanted)
      throw createApiError('disabled', `access was turned off in ${o.identity.displayName}`);
  };
  const s: EndpointSwitch = {
    settled: Promise.resolve({ listening: false, problem: null, leftFile: null }),
    options: {
      ...o,
      hello: () => {
        refuseWhenOff();
        return o.hello();
      },
      dispatch: async (method, params) => {
        refuseWhenOff();
        return o.dispatch(method, params);
      },
    },
    wanted: false,
    opened: null,
    leftFile: null,
  };
  return s;
}

/**
 * Turn the endpoint on or off. Resolves once that is done, with what came of it; of several quick
 * changes the last one counts. Turning on after a failure tries again.
 */
export function setEndpointSwitch(s: EndpointSwitch, on: boolean): Promise<EndpointSwitchState> {
  s.wanted = on;
  return enqueue(s);
}

/**
 * For a quit or `exit` handler: stop listening and take the files away at once. Never throws; a
 * discovery file that could not be removed is in `leftFile`.
 */
export function closeEndpointSwitchSync(s: EndpointSwitch): EndpointSwitchState {
  s.wanted = false;
  if (s.opened) {
    void stop(s, s.opened);
    try {
      removeSocketFileSync(s.opened.socket);
    } catch {
      // a later start removes it
    }
    void enqueue(s);
  } else {
    removeLeftFile(s);
  }
  return { listening: false, problem: null, leftFile: s.leftFile };
}

function enqueue(s: EndpointSwitch): Promise<EndpointSwitchState> {
  const next = () => settle(s);
  s.settled = s.settled.then(next, next);
  return s.settled;
}

/** Bring the endpoint to what is wanted by now. */
async function settle(s: EndpointSwitch): Promise<EndpointSwitchState> {
  let problem: string | null = null;
  if (s.opened && (!s.wanted || s.opened.closing)) {
    await stop(s, s.opened);
    s.opened = null;
  } else if (!s.wanted) {
    removeLeftFile(s);
  }
  if (s.wanted && !s.opened) {
    const opened = openApiEndpoint(s.options);
    s.opened = opened;
    await opened.opened;
    if (opened.file) {
      s.leftFile = null; // the same path, now in use
    } else {
      // closed while it was opening: no failure
      if (!opened.closing) problem = opened.failure ?? 'unknown';
      // it may listen all the same, when only the discovery file could not be written
      await stop(s, opened);
      s.opened = null;
    }
  }
  return {
    listening: s.opened !== null && !s.opened.closing,
    problem,
    leftFile: s.leftFile,
  };
}

/** Listening stops at once, also when the discovery file cannot be removed. */
function stop(s: EndpointSwitch, opened: OpenedEndpoint): Promise<void> {
  // not left to closeOpenedEndpoint: it throws before it has stopped the endpoint
  if (opened.file) s.leftFile = opened.file;
  opened.file = null;
  removeLeftFile(s);
  return closeOpenedEndpoint(opened);
}

function removeLeftFile(s: EndpointSwitch): void {
  if (s.leftFile === null) return;
  try {
    removeApiInstance(s.leftFile);
    s.leftFile = null;
  } catch (e) {
    s.options.log(`[api] the discovery file could not be removed: ${String(e)}`);
  }
}
