/**
 * Two running apps and a client that chooses: real endpoints with real tokens, found through a
 * temporary discovery folder. What matters everywhere: which app a write reached.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type Server, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { ToolListChangedNotificationSchema } from '@modelcontextprotocol/sdk/types.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ONE_WINDOW_APP as FOTO, ONE_WINDOW_MCP } from '../../test/fixtures/one-window-app.js';
import {
  createApiToken,
  discoveryFile,
  removeApiInstance,
  writeApiInstance,
  type ApiInstance,
} from '../host/discovery.js';
import { startApiEndpoint, stopApiEndpoint, type ApiEndpoint } from '../host/endpoint.js';
import { bridgeConnection, closeBridge, createBridge, type Bridge } from './bridge.js';
import type { McpApp } from './mcp-app.js';
import { createMcpServer } from './server.js';

const CHOOSING: McpApp = { ...ONE_WINDOW_MCP, chooseTool: true };
/** Pids that are alive for as long as a test runs. */
const [A, B, C] = [process.pid, process.ppid, 1];
const WRITE = 'develop_set';
const READ = 'photo_view';

type App = {
  ep: ApiEndpoint;
  pid: number;
  token: string;
  /** The calls that reached it, without the hello. */
  seen: string[];
  /** While set, calls are received and not answered. */
  hold: boolean;
};

let dir = '';
let n = 0;
let cleanups: (() => unknown)[] = [];
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'choose-'));
});
afterEach(async () => {
  for (const f of cleanups.reverse()) await f();
  cleanups = [];
  rmSync(dir, { recursive: true, force: true });
});

const sockPath = () =>
  process.platform === 'win32'
    ? `\\\\.\\pipe\\choose-test-${process.pid}-${n++}`
    : join(dir, `s${n++}.sock`);

const publish = (pid: number, socket: string, token: string, over: Partial<ApiInstance> = {}) =>
  writeApiInstance(join(dir, 'instances'), {
    kind: FOTO.discoveryKind,
    version: 1,
    pid,
    socket,
    token,
    appVersion: '1.0.0',
    apiVersion: 1,
    mode: 'packaged',
    startedAt: n++,
    ...over,
  });

const unpublish = (pid: number) => removeApiInstance(discoveryFile(join(dir, 'instances'), pid));

async function run(pid: number, over: Partial<ApiInstance> = {}): Promise<App> {
  const token = createApiToken();
  const app: Omit<App, 'ep'> = { pid, token, seen: [], hold: false };
  const ep = await startApiEndpoint({
    path: sockPath(),
    token,
    helloMethod: FOTO.helloMethod,
    hello: () => ({ methods: ['photo.view', 'develop.set'].map((name) => ({ name })) }),
    dispatch: async (method) => {
      app.seen.push(method);
      return app.hold ? new Promise(() => {}) : { by: pid };
    },
    log: () => {},
  });
  cleanups.push(() => stopApiEndpoint(ep));
  publish(pid, ep.path, token, over);
  return Object.assign(app, { ep });
}

/** It ends as an app does: file first, then the endpoint. */
async function quit(app: App): Promise<void> {
  unpublish(app.pid);
  await stopApiEndpoint(app.ep);
}

const makeBridge = (app: McpApp = CHOOSING, opts: { instance?: string; cwd?: string } = {}) => {
  const b = createBridge({
    identity: FOTO,
    app,
    cwd: '/',
    env: { FOTO_API: join(dir, 'instances') },
    ...opts,
  });
  cleanups.push(() => closeBridge(b));
  return b;
};

async function mcp(app: McpApp = CHOOSING, b: Bridge = makeBridge(app)) {
  const [one, two] = InMemoryTransport.createLinkedPair();
  await createMcpServer(app, bridgeConnection(b)).connect(one);
  const client = new Client({ name: 'test', version: '0' });
  let changes = 0;
  client.setNotificationHandler(ToolListChangedNotificationSchema, () => {
    changes++;
  });
  await client.connect(two);
  cleanups.push(() => client.close());
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = await client.callTool({ name, arguments: args });
    const text = (r.content as { text: string }[]).map((c) => c.text).join('\n');
    return { failed: r.isError === true, text };
  };
  const choose = (pid: unknown) => call('choose_app', { instance: pid });
  /** Until the client has seen the connection end; a call before that is one in flight. */
  const lost = () => until(() => b.client === null || b.client.closed);
  return { client, call, choose, lost, changes: () => changes };
}

type Mcp = Awaited<ReturnType<typeof mcp>>;

async function until(what: () => boolean): Promise<void> {
  while (!what()) await new Promise((r) => setTimeout(r, 5));
}

/** Reads and writes are refused, again and again, and `other` sees none of them. */
async function expectRefused(m: Mcp, other: App | null, text: RegExp): Promise<void> {
  const before = other?.seen.length;
  for (const name of [WRITE, READ, WRITE, READ, WRITE]) {
    const r = await m.call(name);
    expect(r.failed).toBe(true);
    expect(r.text).toMatch(text);
    expect(r.text).toContain('choose_app');
  }
  expect(other?.seen.length).toBe(before);
}

// real sockets on a machine that may be very busy
describe('two apps are running', { timeout: 120_000 }, () => {
  it('before a choice both are refused, with the list and how to choose', async () => {
    const [a, b] = [await run(A), await run(B, { label: 'second' })];
    const m = await mcp();
    await expectRefused(m, null, /^error chooseApp: Several Foto apps are running/);
    const { text } = await m.call(WRITE);
    expect(text).toContain(`pid ${A}  packaged`);
    expect(text).toContain(`pid ${B}  packaged  "second"`);
    expect(text).toContain('`instance`');
    expect([a.seen, b.seen]).toEqual([[], []]);
    expect(text).not.toContain(a.token);
  });

  it('only the chosen one is written to; the choice can be changed, and each is announced', async () => {
    const [a, b] = [await run(A), await run(B)];
    const m = await mcp();
    expect(m.client.getServerCapabilities()).toEqual({ tools: { listChanged: true } });

    const chosen = await m.choose(A);
    expect(chosen.failed).toBe(false);
    expect(chosen.text).toContain(`pid ${A} `);
    expect(m.changes()).toBe(1);
    expect((await m.call(WRITE)).text).toContain(`${A}`);
    expect([a.seen, b.seen]).toEqual([['develop.set'], []]);

    expect((await m.choose(B)).failed).toBe(false);
    expect(m.changes()).toBe(2);
    await m.call(WRITE);
    await m.call(READ);
    expect([a.seen, b.seen]).toEqual([['develop.set'], ['develop.set', 'photo.view']]);
    await until(() => a.ep.sockets.size === 0); // the connection before is closed
  });

  it('a pid that is not running, or no pid, changes nothing', async () => {
    const [a, b] = [await run(A), await run(B)];
    const m = await mcp();
    await m.choose(A);
    for (const bad of [999_999_999, undefined, `${B}`, 1.5, -1, 0]) {
      const { failed, text } = await m.choose(bad);
      expect(failed).toBe(true);
      expect(text).toMatch(/^error invalid: No .*as an integer/);
      expect(text).toContain(`pid ${A} `);
      expect(text).toContain(`pid ${B} `);
    }
    await m.call(WRITE);
    expect([a.seen, b.seen]).toEqual([['develop.set'], []]);
    expect(m.changes()).toBe(1);
  });

  it('the chosen one quits: the one left is not used until it is chosen', async () => {
    const [a, b] = [await run(A), await run(B)];
    const m = await mcp();
    await m.choose(A);
    await m.call(WRITE);
    await quit(a);
    await m.lost();
    await expectRefused(m, b, /^error chooseApp: The chosen app \(pid \d+\) is gone/);
    expect((await m.client.listTools()).tools.map((t) => t.name)).toEqual([
      READ,
      WRITE,
      'choose_app',
    ]);
    expect(b.seen).toEqual([]);
    expect((await m.choose(B)).failed).toBe(false); // the only one, and still a choice
    await m.call(WRITE);
    expect(b.seen).toEqual(['develop.set']);
  });

  it('all quit and another starts: it is not used until it is chosen', async () => {
    const [a, b] = [await run(A), await run(B)];
    const m = await mcp();
    await m.choose(A);
    await quit(a);
    await quit(b);
    await m.lost();
    await expectRefused(m, null, /^error noInstance: .*is gone.*No running Foto app found/s);
    expect((await m.choose(B)).text).toContain('No running Foto app found');
    await expectRefused(m, await run(B), /is gone/);
  });

  it.each([
    [READ, /^error chooseApp: The chosen app/],
    [WRITE, /^error connectionLost: .*may or may not have run/],
  ])('the chosen one quits during %s: it is not sent to the other', async (name, text) => {
    const [a, b] = [await run(A), await run(B)];
    const m = await mcp();
    await m.choose(A);
    a.hold = true;
    const running = m.call(name);
    await until(() => a.seen.length === 1);
    await quit(a);
    expect((await running).text).toMatch(text);
    await expectRefused(m, b, /is gone/);
    expect(b.seen).toEqual([]);
  });

  it('the same pid with another token is another app', async () => {
    const [a, b] = [await run(A), await run(B)];
    const m = await mcp();
    await m.choose(A);
    await quit(a);
    await m.lost();
    const again = await run(A);
    await expectRefused(m, again, /is gone/);
    expect([again.seen, b.seen]).toEqual([[], []]);
    await m.choose(A);
    await m.call(WRITE);
    expect(again.seen).toEqual(['develop.set']);
  });

  it('the chosen one crashed and left its file: no other is used', async () => {
    const [a, b] = [await run(A), await run(B)];
    const m = await mcp();
    await m.choose(A);
    await stopApiEndpoint(a.ep);
    await m.lost();
    await expectRefused(m, b, /does not answer/);
    await quit(b);
    await expectRefused(m, b, /does not answer/); // only the old file is left
    const back = await run(B);
    await expectRefused(m, back, /does not answer/);
  });

  it('a file nobody answers for can be chosen by mistake: the other is not used instead', async () => {
    const b = await run(B);
    publish(A, sockPath(), createApiToken());
    const m = await mcp();
    const r = await m.choose(A);
    expect(r).toMatchObject({ failed: true });
    expect(r.text).toContain('does not answer');
    await expectRefused(m, b, /does not answer/);
    expect((await m.choose(B)).failed).toBe(false);
  });
});

describe('a choice while something is under way', { timeout: 120_000 }, () => {
  /** An app that is slow to answer the hello. */
  async function runSlow(pid: number) {
    const lines: string[] = [];
    const sockets: Socket[] = [];
    let release = () => {};
    const server: Server = createServer((s) => {
      sockets.push(s);
      s.on('error', () => {});
      s.on('data', (d) => {
        for (const line of d.toString('utf8').trim().split('\n')) {
          const { id, method } = JSON.parse(line) as { id: number; method: string };
          lines.push(method);
          const reply = () =>
            s.write(`${JSON.stringify({ jsonrpc: '2.0', id, result: { methods: [] } })}\n`);
          if (method === FOTO.helloMethod) release = reply;
          else reply();
        }
      });
    });
    const path = sockPath();
    await new Promise<void>((r) => server.listen(path, r));
    cleanups.push(() => {
      for (const s of sockets) s.destroy();
      server.close();
    });
    publish(pid, path, createApiToken());
    return { lines, sockets, release: () => release() };
  }

  it('the connection that was being made is not used afterwards', async () => {
    const slow = await runSlow(A);
    const b = await run(B);
    const bridge = makeBridge();
    const m = await mcp(CHOOSING, bridge);
    const first = m.choose(A);
    await until(() => slow.lines.length === 1);
    const write = m.call(WRITE); // waits for the same connection
    const second = m.choose(B);
    expect((await second).failed).toBe(false);
    const connected = bridge.client;
    slow.release();
    expect((await first).failed).toBe(true);
    const w = await write;
    expect(w.text).toMatch(/^error notSent: /);
    await until(() => slow.sockets.every((s) => s.destroyed));
    expect(bridge.client).toBe(connected);
    expect(b.seen).toEqual([]);
    await m.call(WRITE);
    expect(b.seen).toEqual(['develop.set']);
    expect(slow.lines).toEqual([FOTO.helloMethod]);
  });

  it('a read and a write in flight end; neither runs in the app chosen now', async () => {
    const [a, b] = [await run(A), await run(B)];
    const m = await mcp();
    await m.choose(A);
    a.hold = true;
    const running = [m.call(READ), m.call(WRITE)];
    await until(() => a.seen.length === 2);
    expect((await m.choose(B)).failed).toBe(false);
    for (const r of await Promise.all(running)) {
      expect(r.text).toMatch(/^error connectionLost: Another app was chosen/);
      expect(r.text).toContain(`(\`choose_app\` with \`instance\` ${A}) and read the state again`);
    }
    expect(b.seen).toEqual([]);
    await m.call(WRITE);
    expect(b.seen).toEqual(['develop.set']);
  });

  it('a request that began before the choice does not go to the app chosen after it', async () => {
    const [a, b] = [await run(A), await run(B)];
    const conn = bridgeConnection(makeBridge());
    await conn.chooseApp!(A);
    const request = conn.pin!();
    await request.hello(); // what the server does first
    await conn.chooseApp!(B);
    await expect(request.call('develop.set', {})).rejects.toMatchObject({ code: 'notSent' });
    await expect(request.hello()).rejects.toMatchObject({ code: 'notSent' });
    const racing = conn.pin!().call('photo.view', {});
    const chosen = conn.chooseApp!(A);
    await expect(racing).rejects.toBeInstanceOf(Error);
    expect(await chosen).toMatchObject({ changed: true });
    expect([a.seen, b.seen]).toEqual([[], []]);
  });

  it('two choices at once: the calls go to the last one', async () => {
    const [a, b] = [await run(A), await run(B)];
    const m = await mcp();
    const [, last] = await Promise.all([m.choose(A), m.choose(B)]);
    expect(last!.failed).toBe(false);
    await m.call(WRITE);
    expect([a.seen, b.seen]).toEqual([[], ['develop.set']]);
  });
});

describe(
  'never chosen, and another run takes the place of the one used',
  { timeout: 120_000 },
  () => {
    const MOVED = /^error chooseApp: .*this one was not sent to it.*before writing/s;
    const APP: McpApp = { ...CHOOSING, rereadMethod: 'photo.view' };

    it.each([READ, WRITE])('%s is refused once, and the next call reaches it', async (name) => {
      const a = await run(A);
      const m = await mcp(APP);
      expect((await m.call(READ)).failed).toBe(false); // the first connection is not refused
      await quit(a);
      await m.lost();
      const b = await run(B);
      const { text } = await m.call(name);
      expect(text).toMatch(MOVED);
      expect(text).toContain(`(pid ${A})`);
      expect(text).toContain(`pid ${B} `);
      expect(text).toContain('`photo_view`');
      expect(text).toContain('choose_app');
      expect(b.seen).toEqual([]);
      expect((await m.call(WRITE)).failed).toBe(false);
      expect(b.seen).toEqual(['develop.set']);
    });

    it('the same pid with another token is another run, each time', async () => {
      let app = await run(A);
      const m = await mcp(APP);
      await m.call(READ);
      for (let i = 0; i < 2; i++) {
        await quit(app);
        await m.lost();
        app = await run(A);
        expect((await m.call(WRITE)).text).toMatch(MOVED);
        expect(app.seen).toEqual([]);
        expect((await m.call(WRITE)).failed).toBe(false);
      }
    });

    it('the same run after a lost connection is not refused', async () => {
      const a = await run(A);
      const m = await mcp(APP);
      await m.call(READ);
      for (const s of a.ep.sockets) s.destroy();
      await m.lost();
      expect((await m.call(WRITE)).failed).toBe(false);
      expect(a.seen).toEqual(['photo.view', 'develop.set']);
    });

    it('noticed by the list of tools: the next calls are still refused, all that came together', async () => {
      const a = await run(A);
      const m = await mcp(APP);
      await m.call(READ);
      await quit(a);
      await m.lost();
      const b = await run(B);
      await m.client.listTools();
      await m.client.listTools();
      const texts = (await Promise.all([WRITE, READ, WRITE].map((n) => m.call(n)))).map(
        (r) => r.text,
      );
      for (const text of texts) expect(text).toMatch(MOVED);
      expect(b.seen).toEqual([]);
      expect((await m.call(WRITE)).failed).toBe(false);
    });

    it('every request that began before is refused, also after the first refusal', async () => {
      const a = await run(A);
      const bridge = makeBridge(APP);
      const conn = bridgeConnection(bridge);
      await conn.call('photo.view', {});
      const early = [conn.pin!(), conn.pin!(), conn.pin!()];
      await quit(a);
      await until(() => bridge.client!.closed);
      const b = await run(B);
      const moved = { code: 'chooseApp' };
      const write = (line: Pick<typeof conn, 'call'>) => line.call('develop.set', {});
      await Promise.all(early.slice(1).map((l) => expect(write(l)).rejects.toMatchObject(moved)));
      const late = conn.pin!();
      await expect(write(early[0]!)).rejects.toMatchObject(moved);
      expect(b.seen).toEqual([]);
      await expect(write(late)).resolves.toEqual({ by: B });
    });

    it('a read in flight is not moved to it; a write in flight may have run, and the next is refused', async () => {
      const a = await run(A);
      const m = await mcp(APP);
      await m.call(READ);
      a.hold = true;
      const running = [m.call(READ), m.call(WRITE)];
      await until(() => a.seen.length === 3);
      const b = await run(B);
      await quit(a);
      const [read, write] = await Promise.all(running);
      expect(read!.text).toMatch(MOVED);
      expect(write!.text).toMatch(/^error connectionLost: The connection to the app dropped/);
      expect(b.seen).toEqual([]);
    });

    it('a refusal that a cancelled request got does not count', async () => {
      const a = await run(A);
      const bridge = makeBridge(APP);
      const conn = bridgeConnection(bridge);
      await conn.call('photo.view', {});
      await quit(a);
      await until(() => bridge.client!.closed);
      const b = await run(B);
      const write = (signal?: AbortSignal) => conn.pin!(signal).call('develop.set', {});
      await expect(write(AbortSignal.abort())).rejects.toMatchObject({ code: 'chooseApp' });
      await expect(write()).rejects.toMatchObject({ code: 'chooseApp' });
      expect(b.seen).toEqual([]);
      await expect(write()).resolves.toEqual({ by: B });
    });

    it('two others run instead: choosing one is enough', async () => {
      const a = await run(A);
      const m = await mcp(APP);
      await m.call(READ);
      await quit(a);
      await m.lost();
      const [b, c] = [await run(B), await run(C)];
      await expectRefused(m, b, /^error chooseApp: Several/);
      await m.choose(C);
      expect((await m.call(WRITE)).failed).toBe(false);
      expect([b.seen, c.seen]).toEqual([[], ['develop.set']]);
    });

    it('without chooseTool the call goes to it, as before', async () => {
      const a = await run(A);
      const m = await mcp(ONE_WINDOW_MCP);
      await m.call(READ);
      await quit(a);
      await m.lost();
      const b = await run(B);
      expect((await m.call(WRITE)).failed).toBe(false);
      expect(b.seen).toEqual(['develop.set']);
    });
  },
);

describe('where there is nothing to choose', { timeout: 120_000 }, () => {
  async function expectNotNeeded(m: Mcp, pid: number, used: App, why: string) {
    const r = await m.choose(pid);
    expect(r.text).toMatch(/^error invalid: Not needed/);
    expect(r.text).toContain(why);
    expect(r.text).toContain(`pid ${used.pid} `);
    expect(m.changes()).toBe(0);
    await m.call(WRITE);
    expect(used.seen).toEqual(['develop.set']);
  }

  it('one app, never chosen: the call works, choosing is refused', async () => {
    const a = await run(A);
    const m = await mcp();
    await expectNotNeeded(m, A, a, 'the only one running');
    await expect(m.choose(A)).resolves.toMatchObject({ failed: true }); // connected by now
  });

  it('--instance', async () => {
    const [a, b] = [await run(A), await run(B)];
    const m = await mcp(CHOOSING, makeBridge(CHOOSING, { instance: `${A}` }));
    await expectNotNeeded(m, B, a, `--instance ${A}`);
    await quit(a);
    expect((await m.choose(B)).text).toContain(`No running app with pid ${A}`);
    expect((await m.call(WRITE)).failed).toBe(true);
    expect(b.seen).toEqual([]);
  });

  it('the folder', async () => {
    const [a, b] = [await run(A, { projectRoot: '/w/a' }), await run(B, { projectRoot: '/w/b' })];
    const m = await mcp(CHOOSING, makeBridge(CHOOSING, { cwd: '/w/a/src' }));
    await expectNotNeeded(m, B, a, 'its folder contains /w/a/src');
    expect(b.seen).toEqual([]);
  });

  it('the app of the folder does not answer and several others run: one can be chosen', async () => {
    publish(A, sockPath(), createApiToken(), { projectRoot: '/w/a' });
    const [b, c] = [await run(B, { projectRoot: '/w/b' }), await run(C, { projectRoot: '/w/c' })];
    const m = await mcp(CHOOSING, makeBridge(CHOOSING, { cwd: '/w/a' }));
    await expectRefused(m, b, /^error chooseApp: Several Foto apps are running/);
    expect((await m.choose(C)).failed).toBe(false);
    await m.call(WRITE);
    expect([b.seen, c.seen]).toEqual([[], ['develop.set']]);
  });

  it('a second app starts later: the calls stay with the first until one is chosen', async () => {
    const a = await run(A);
    const m = await mcp();
    await m.call(WRITE);
    const b = await run(B);
    await m.call(WRITE);
    expect([a.seen.length, b.seen.length]).toEqual([2, 0]);
    expect((await m.choose(B)).failed).toBe(false);
    await m.call(WRITE);
    expect([a.seen.length, b.seen.length]).toEqual([2, 1]);
  });
});

describe('the tool', { timeout: 120_000 }, () => {
  it('is always listed, with its hints and its one argument', async () => {
    const m = await mcp();
    const { tools } = await m.client.listTools();
    expect(tools.at(-1)).toMatchObject({
      name: 'choose_app',
      inputSchema: { required: ['instance'], additionalProperties: false },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    });
    for (const pid of [A, undefined])
      expect((await m.choose(pid)).text).toMatch(
        /^error noInstance: No running Foto app found.*same call to choose_app lists/,
      );
  });

  it('without chooseTool nothing of it is there, and the texts are the ones before', async () => {
    const [a, b] = [await run(A), await run(B)];
    const bridge = makeBridge(ONE_WINDOW_MCP);
    expect(Object.keys(bridgeConnection(bridge))).toEqual(['hello', 'call', 'close']);
    const m = await mcp(ONE_WINDOW_MCP, bridge);
    expect(m.client.getServerCapabilities()).toEqual({ tools: {} });
    expect((await m.client.listTools()).tools.map((t) => t.name)).toEqual([READ, WRITE]);
    expect((await m.choose(A)).text).toBe('error unknownMethod: no tool choose_app');
    expect((await m.call(WRITE)).text).toBe(
      `error noInstance: Several apps are running; choose one with --instance <pid>:\n  pid ${B}  packaged\n  pid ${A}  packaged`,
    );
    await quit(a);
    await m.call(WRITE); // the only one left is used, as before
    expect(b.seen).toEqual(['develop.set']);
  });

  it('a method of the same tool name, or a connection that cannot choose, is an error at once', () => {
    const conn = bridgeConnection(makeBridge());
    const spec = { ...CHOOSING.catalogue[0]!, name: 'choose.app' };
    const clash: McpApp = { ...CHOOSING, catalogue: [spec] };
    expect(() => createMcpServer(clash, conn)).toThrow('choose.app');
    expect(() => createMcpServer({ ...clash, chooseTool: false }, conn)).not.toThrow();
    const { hello, call, close } = conn;
    expect(() => createMcpServer(CHOOSING, { hello, call, close })).toThrow('no chooseApp');
    const { chooseApp } = conn;
    expect(() => createMcpServer(CHOOSING, { hello, call, close, chooseApp: chooseApp! })).toThrow(
      'no pin',
    );
    expect(() => createMcpServer(ONE_WINDOW_MCP, { hello, call, close })).not.toThrow();
  });
});
