/**
 * Apps that come and go, choices, reads and writes in a random order (from a fixed seed), over real
 * sockets: no call may reach an app the client was not told about.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { ONE_WINDOW_APP as FOTO, ONE_WINDOW_MCP } from '../../test/fixtures/one-window-app.js';
import {
  createApiToken,
  discoveryFile,
  removeApiInstance,
  writeApiInstance,
} from '../host/discovery.js';
import { startApiEndpoint, stopApiEndpoint, type ApiEndpoint } from '../host/endpoint.js';
import { bridgeConnection, closeBridge, createBridge } from './bridge.js';
import { isRpcError } from './rpc-error.js';

type App = { pid: number; token: string; ep: ApiEndpoint; startedAt: number; up: boolean };
/** A call as the app got it. */
type Got = { token: string; startedAt: number; k: number };

let dir = '';
/** Orders the events of a run. */
let clock = 0;
let got: Got[] = [];
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'race-'));
  clock = 0;
  got = [];
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function createRandom(seed: number): () => number {
  let s = seed;
  return () => (s = (s * 1_103_515_245 + 12_345) & 0x7fffffff) / 0x7fffffff;
}

async function start(pid: number, random: () => number): Promise<App> {
  const token = createApiToken();
  const startedAt = ++clock;
  const ep = await startApiEndpoint({
    path:
      process.platform === 'win32'
        ? `\\\\.\\pipe\\race-test-${process.pid}-${startedAt}`
        : join(dir, `s${startedAt}.sock`),
    token,
    helloMethod: FOTO.helloMethod,
    hello: () => ({ methods: ['photo.view', 'develop.set'].map((name) => ({ name })) }),
    dispatch: async (_method, params) => {
      got.push({ token, startedAt, k: (params as { k: number }).k });
      await sleep(random() * 4);
      return { by: token };
    },
    log: () => {},
  });
  writeApiInstance(join(dir, 'instances'), {
    kind: FOTO.discoveryKind,
    version: 1,
    pid,
    socket: ep.path,
    token,
    appVersion: '1.0.0',
    apiVersion: 1,
    mode: 'packaged',
    startedAt,
  });
  return { pid, token, ep, startedAt, up: true };
}

async function stop(app: App): Promise<void> {
  app.up = false;
  removeApiInstance(discoveryFile(join(dir, 'instances'), app.pid));
  await stopApiEndpoint(app.ep);
}

const makeBridge = () =>
  createBridge({
    identity: FOTO,
    app: { ...ONE_WINDOW_MCP, chooseTool: true },
    cwd: '/',
    env: { FOTO_API: join(dir, 'instances') },
  });

it.each([1, 7])(
  'a call only reaches the app chosen when it began (seed %i)',
  async (seed) => {
    const random = createRandom(seed);
    const apps = [await start(process.pid, random), await start(process.ppid, random)];
    const b = makeBridge();
    const conn = bridgeConnection(b);
    const jobs: Promise<unknown>[] = [];
    /** By call: the token of the app chosen when it began. */
    const wanted: (string | undefined)[] = [];
    await conn.chooseApp!(apps[0]!.pid);
    for (let step = 0; step < 400; step++) {
      const r = random();
      const i = Math.floor(random() * apps.length);
      const app = apps[i]!;
      if (r < 0.55) {
        const line = conn.pin!();
        const k = wanted.push(b.choice!.chosen!.token) - 1;
        const method = random() < 0.4 ? 'photo.view' : 'develop.set';
        const wait = random() < 0.3 ? random() * 3 : 0;
        jobs.push(
          (async () => {
            await line.hello().catch(() => {});
            if (wait > 0) await sleep(wait);
            await line.call(method, { k }).catch(() => {});
          })(),
        );
      } else if (r < 0.75) jobs.push(conn.chooseApp!(app.pid));
      else if (r < 0.88) {
        if (app.up) await stop(app);
        if (random() < 0.8) apps[i] = await start(app.pid, random);
      } else if (r < 0.9) closeBridge(b);
      else await sleep(random() * 4);
      if (random() < 0.3) await sleep(0);
    }
    await Promise.all(jobs);
    closeBridge(b);
    for (const a of apps) if (a.up) await stop(a);
    expect(got.length).toBeGreaterThan(20);
    expect(got.filter((g) => g.token !== wanted[g.k])).toEqual([]);
  },
  120_000,
);

it.each([1, 7])(
  'without a choice, no call reaches a new run untold (seed %i)',
  async (seed) => {
    const random = createRandom(seed);
    const pids = [process.pid, process.ppid];
    const first = await start(pids[0]!, random);
    let app = first;
    const b = makeBridge();
    const conn = bridgeConnection(b);
    await conn.hello();
    const jobs: Promise<unknown>[] = [];
    const began: number[] = [];
    /** When a call was refused because of another run. */
    const told: number[] = [];
    for (let step = 0; step < 400; step++) {
      const r = random();
      if (r < 0.6) {
        const line = conn.pin!();
        const k = began.push(++clock) - 1;
        const method = random() < 0.4 ? 'photo.view' : 'develop.set';
        const wait = random() < 0.3 ? random() * 3 : 0;
        jobs.push(
          (async () => {
            await line.hello().catch(() => {});
            if (wait > 0) await sleep(wait);
            await line.call(method, { k }).catch((e: unknown) => {
              if (isRpcError(e) && e.code === 'chooseApp') told.push(++clock);
            });
          })(),
        );
      } else if (r < 0.7) jobs.push(conn.hello().catch(() => {}));
      else if (r < 0.8) {
        await stop(app);
        app = await start(pids[Math.floor(random() * 2)]!, random);
      } else await sleep(random() * 4);
      if (random() < 0.3) await sleep(0);
    }
    await Promise.all(jobs);
    closeBridge(b);
    await stop(app);
    expect(new Set(got.map((g) => g.token)).size).toBeGreaterThan(3);
    const untold = got.filter(
      (g) => g.token !== first.token && !told.some((at) => at > g.startedAt && at < began[g.k]!),
    );
    expect(untold).toEqual([]);
  },
  120_000,
);
