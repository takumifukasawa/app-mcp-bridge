/** Turning the endpoint on and off, over real sockets and discovery files in a temp directory. */
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ONE_WINDOW_APP } from '../../test/fixtures/one-window-app.js';
import { discoveryFile, socketAnswers, type ApiInstance } from './discovery.js';
import { apiEndpointEnabledBySetting } from './enable.js';
import {
  closeEndpointSwitchSync,
  createEndpointSwitch,
  setEndpointSwitch,
  type EndpointSwitch,
} from './endpoint-switch.js';
import type { OpenApiEndpointOptions } from './open-endpoint.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

/** File modes are what makes a removal fail here; Windows has none and root ignores them. */
const NO_MODES = process.platform === 'win32' || process.getuid?.() === 0;

const APP = { ...ONE_WINDOW_APP, id: 'switch-test', socketPrefix: 'switchtest' };
const ON = { listening: true, problem: null, leftFile: null };
const OFF = { listening: false, problem: null, leftFile: null };

let dir = '';
let file = '';
let log: string[] = [];
let sw: EndpointSwitch;

function create(o: Partial<OpenApiEndpointOptions> = {}): EndpointSwitch {
  sw = createEndpointSwitch({
    identity: APP,
    dir,
    hello: () => 'hello',
    dispatch: async (method) => method,
    describe: () => ({ appVersion: '1.0.0', apiVersion: 1, mode: 'packaged' }),
    log: (l) => log.push(l),
    ...o,
  });
  return sw;
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ep-switch-'));
  file = discoveryFile(dir, process.pid);
  log = [];
});
afterEach(async () => {
  chmodSync(dir, 0o700);
  await setEndpointSwitch(sw, false);
  rmSync(dir, { recursive: true, force: true });
});

const instance = () => JSON.parse(readFileSync(file, 'utf8')) as ApiInstance;

/** Sends all calls after the hello in one write; resolves with the answers when `count` came. */
function calls(inst: ApiInstance, methods: string[], count = methods.length + 1) {
  return new Promise<unknown[]>((resolve, reject) => {
    const c = connect(inst.socket);
    let text = '';
    const lines = () => text.split('\n').slice(0, -1);
    c.setEncoding('utf8');
    c.on('error', reject);
    c.on('close', () => resolve(lines().map((l) => JSON.parse(l) as unknown)));
    c.on('data', (chunk: string) => {
      text += chunk;
      if (lines().length >= count) c.destroy();
    });
    const all = [{ method: 'foto.hello', params: { token: inst.token } }].concat(
      methods.map((method) => ({ method, params: { token: '' } })),
    );
    c.write(all.map((m, id) => `${JSON.stringify({ jsonrpc: '2.0', id, ...m })}\n`).join(''));
  });
}

const works = async () => {
  expect(await calls(instance(), ['photo.view'])).toMatchObject([
    { result: 'hello' },
    { result: 'photo.view' },
  ]);
};

describe('an endpoint that is turned on and off', () => {
  it('listens only while it is on', async () => {
    create();
    expect(await sw.settled).toEqual(OFF);
    expect(await setEndpointSwitch(sw, true)).toEqual(ON);
    await works();
    const { socket, token } = instance();
    expect(await setEndpointSwitch(sw, true)).toEqual(ON);
    expect(instance().token).toBe(token); // the same endpoint
    expect(await setEndpointSwitch(sw, false)).toEqual(OFF);
    expect(await socketAnswers(socket)).toBe(false);
    expect(existsSync(file)).toBe(false);
    expect(log.join('\n')).not.toContain(token);
  });

  it('ends in the last wanted state after quick changes, from off and from on', async () => {
    create();
    for (let round = 0; round < 2; round++) {
      void setEndpointSwitch(sw, true);
      void setEndpointSwitch(sw, false);
      expect(await setEndpointSwitch(sw, true)).toEqual(ON);
      await works();
    }
    // while the last change is under way
    void setEndpointSwitch(sw, false);
    await Promise.resolve();
    void setEndpointSwitch(sw, true);
    expect(await sw.settled).toEqual(ON);
    await works();
    void setEndpointSwitch(sw, true);
    expect(await setEndpointSwitch(sw, false)).toEqual(OFF);
    expect(existsSync(file)).toBe(false);
  });

  it('refuses a call that arrives once it is wanted off', async () => {
    const seen: string[] = [];
    create({
      dispatch: async (method) => {
        seen.push(method);
        void setEndpointSwitch(sw, false);
        return null;
      },
    });
    await setEndpointSwitch(sw, true);
    // the second call is read together with the first, before the connection is closed
    await calls(instance(), ['first', 'second']);
    expect(await sw.settled).toEqual(OFF);
    expect(seen).toEqual(['first']);
    expect(log).toContain('[api] second failed (disabled)');
    await expect(sw.options.dispatch('third', {})).rejects.toMatchObject({
      apiError: { code: 'disabled' },
    });
  });

  it('tells why it does not listen, and tries again', async () => {
    create();
    rmSync(dir, { recursive: true });
    writeFileSync(dir, ''); // the discovery folder is a file: the socket opens, the file cannot be written
    const failed = await setEndpointSwitch(sw, true);
    expect(failed).toEqual({ ...OFF, problem: expect.stringMatching(/EEXIST|ENOTDIR/) as string });
    expect(failed.problem).not.toMatch(/[0-9a-f]{64}/);
    expect(log.join('\n')).not.toMatch(/[0-9a-f]{64}/);
    expect(await setEndpointSwitch(sw, false)).toEqual(OFF);
    rmSync(dir);
    expect(await setEndpointSwitch(sw, true)).toEqual(ON);
    await works();
  });

  it('stops listening after a failure behind the open socket', async () => {
    let socket = '';
    create({
      describe: () => {
        socket = sw.opened!.socket;
        throw new Error('no version');
      },
    });
    expect(await setEndpointSwitch(sw, true)).toEqual({ ...OFF, problem: 'no version' });
    expect(await socketAnswers(socket)).toBe(false);
  });

  it.skipIf(NO_MODES)('stops listening when the discovery file cannot be removed', async () => {
    create();
    await setEndpointSwitch(sw, true);
    const { socket, token } = instance();
    chmodSync(dir, 0o500);
    expect(await setEndpointSwitch(sw, false)).toEqual({ ...OFF, leftFile: file });
    expect(await socketAnswers(socket)).toBe(false);
    expect(existsSync(file)).toBe(true);
    expect(log.join('\n')).not.toContain(token);
    // on again with the file still in the way, then without
    expect(await setEndpointSwitch(sw, true)).toMatchObject({ listening: false, leftFile: file });
    chmodSync(dir, 0o700);
    expect(await setEndpointSwitch(sw, false)).toEqual(OFF);
    expect(existsSync(file)).toBe(false);
    expect(await setEndpointSwitch(sw, true)).toEqual(ON);
  });
});

describe('closing at process exit', () => {
  it('takes the files away at once, and the switch still works', async () => {
    create();
    await setEndpointSwitch(sw, true);
    const { socket } = instance();
    expect(closeEndpointSwitchSync(sw)).toEqual(OFF);
    expect(existsSync(file)).toBe(false);
    if (process.platform !== 'win32') expect(existsSync(socket)).toBe(false);
    expect(closeEndpointSwitchSync(sw)).toEqual(OFF); // a second quit event
    expect(await socketAnswers(socket)).toBe(false);
    expect(await setEndpointSwitch(sw, true)).toEqual(ON);
    await works();
  });

  it('while it is opening: it does not end up listening', async () => {
    create();
    const change = setEndpointSwitch(sw, true);
    await Promise.resolve();
    const { socket } = sw.opened!;
    closeEndpointSwitchSync(sw);
    expect(await change).toEqual(OFF);
    expect(await sw.settled).toEqual(OFF);
    expect(await socketAnswers(socket)).toBe(false);
    expect(existsSync(file)).toBe(false);
  });

  it.skipIf(NO_MODES)('does not throw when the discovery file cannot be removed', async () => {
    create();
    await setEndpointSwitch(sw, true);
    const { socket } = instance();
    chmodSync(dir, 0o500);
    expect(closeEndpointSwitchSync(sw)).toEqual({ ...OFF, leftFile: file });
    expect(await socketAnswers(socket)).toBe(false);
  });
});

describe('the rule for an app with a setting', () => {
  const SWITCH = '--foto-api';
  it.each([
    // env, argv, with the setting off, with the setting on
    [{}, [], false, true],
    [{ ELECTRON_RENDERER_URL: 'http://localhost:5173' }, [], false, true],
    [{ FOTO_API_ENDPOINT: '1' }, [], true, true],
    [{}, [SWITCH], true, true],
    [{ FOTO_API_ENDPOINT: '0' }, [], false, false],
    [{ FOTO_API_ENDPOINT: '0' }, [SWITCH], false, false],
    [{ FOTO_TEST: '1' }, [], false, false],
    [{ FOTO_TEST: '1', FOTO_API: '' }, [], false, false],
    [{ FOTO_TEST: '1', FOTO_API: '/own' }, [], false, true],
    [{ FOTO_TEST: '1', FOTO_API_ENDPOINT: '1' }, [], true, true],
    [{ FOTO_TEST: '1' }, [SWITCH], true, true],
    [{ FOTO_TEST: '1', FOTO_API: '/own', FOTO_API_ENDPOINT: '0' }, [], false, false],
  ] as [Record<string, string>, string[], boolean, boolean][])(
    '%j %j: %s / %s',
    (env, argv, whenOff, whenOn) => {
      expect(apiEndpointEnabledBySetting(ONE_WINDOW_APP, env, argv, false)).toBe(whenOff);
      expect(apiEndpointEnabledBySetting(ONE_WINDOW_APP, env, argv, true)).toBe(whenOn);
    },
  );
});
