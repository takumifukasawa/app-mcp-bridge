/**
 * A second app built from the package only: one window, two methods, one error code of its own, no
 * projects. Endpoint, client and MCP run end to end in plain Node.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApiError, type ApiCall, type ApiImage } from '../src/contract/index.js';
import { writeApiInstance } from '../src/host/discovery.js';
import {
  callWindowBridge,
  closeOpenedEndpoint,
  createApiRouter,
  createCallLog,
  createWindowBridge,
  discoveryDir,
  goneWindowBridge,
  helloOf,
  listApiInstances,
  openApiEndpoint,
  readyWindowBridge,
  registerMainApiHandler,
  replyWindowBridge,
  routeApiCall,
  withCallLog,
  type ApiAppIdentity,
  type OpenedEndpoint,
} from '../src/host/index.js';
import { bridgeConnection, createBridge, createMcpServer } from '../src/mcp/index.js';
import {
  connectApiHandlerRegistry,
  createApiHandlerRegistry,
  registerApiHandler,
} from '../src/window/index.js';
import {
  ONE_WINDOW_APP as FOTO,
  ONE_WINDOW_MCP as FOTO_MCP,
  ONE_WINDOW_METHODS as METHODS,
} from './fixtures/one-window-app.js';
import { TWO_WINDOW_APP } from './fixtures/two-window-app.js';

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47]);

/** The app: a router in "main", a registry in its one "window", a function call as the IPC. */
function createFoto(
  dir: string,
  view: () => unknown = () => {
    const path = join(dir, 'view.png');
    writeFileSync(path, PNG);
    return { path, width: 1, height: 1 };
  },
) {
  const develop = { exposure: 0, open: true };
  const lines: string[] = [];
  let toWindow: ((c: ApiCall) => void) | null = null;
  const bridge = createWindowBridge({
    gone: { photo: 'noWindow' },
    send: (_role, call) => {
      toWindow?.(call);
      return toWindow !== null;
    },
  });
  const router = createApiRouter<'photo'>({
    methods: METHODS,
    callWindow: (role, method, params, ms) => callWindowBridge(bridge, role, method, params, ms),
  });
  registerMainApiHandler(router, 'photo.view', view);

  const page = createApiHandlerRegistry('photo');
  registerApiHandler(page, 'develop.set', (params) => {
    if (!develop.open) throw createApiError('noPhoto', 'no photo is open', { hint: 'photo.view' });
    develop.exposure = (params as { exposure: number }).exposure;
    return { exposure: develop.exposure };
  });
  connectApiHandlerRegistry(page, {
    onCall: (cb) => {
      toWindow = cb;
      return () => (toWindow = null);
    },
    reply: (r) => replyWindowBridge(bridge, 'photo', r),
    ready: () => readyWindowBridge(bridge, 'photo'),
  });

  const log = createCallLog({
    write: async (l) => lines.push(`${l.method} ${l.outcome}`),
  });
  const open = (): OpenedEndpoint =>
    openApiEndpoint({
      identity: FOTO,
      dir: join(dir, 'instances'),
      hello: () =>
        helloOf(router, { name: FOTO.id, version: '1.0.0', mode: 'packaged', apiVersion: 1 }),
      dispatch: withCallLog(log, (method, params) => routeApiCall(router, method, params)),
      audit: log,
      describe: () => ({
        appVersion: '1.0.0',
        apiVersion: 1,
        mode: 'packaged',
      }),
      log: () => {},
    });
  return { develop, router, bridge, lines, open };
}

let dir = '';
let opened: OpenedEndpoint | null = null;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'foto-'));
});
afterEach(async () => {
  if (opened) await closeOpenedEndpoint(opened);
  opened = null;
  rmSync(dir, { recursive: true, force: true });
});

/** An MCP client talking to the fake app's MCP server, as Claude Desktop would (cwd "/"). */
async function mcpClient() {
  const conn = bridgeConnection(
    createBridge({
      identity: FOTO,
      app: FOTO_MCP,
      cwd: '/',
      env: { FOTO_API: join(dir, 'instances') },
    }),
  );
  const [a, b] = InMemoryTransport.createLinkedPair();
  await createMcpServer(FOTO_MCP, conn).connect(a);
  const client = new Client({ name: 'test', version: '0' });
  await client.connect(b);
  return {
    client,
    close: async () => {
      await client.close();
      conn.close();
    },
  };
}

describe('a second app from the package', () => {
  it('lists and calls its tools over MCP: a write, an image, its own error code', async () => {
    const foto = createFoto(dir);
    opened = foto.open();
    const file = await opened.opened;
    const listed = JSON.parse(readFileSync(file!, 'utf8')) as object;
    expect(listed).not.toHaveProperty('projectRoot');
    expect(listed).not.toHaveProperty('worktreeRoot');
    const { client, close } = await mcpClient();

    expect(client.getServerVersion()).toMatchObject({ name: 'foto', version: '1.0.0' });
    const { tools } = await client.listTools();
    expect(tools.map((t) => [t.name, t.annotations?.readOnlyHint])).toEqual([
      ['photo_view', true],
      ['develop_set', false],
    ]);

    const set = await client.callTool({ name: 'develop_set', arguments: { exposure: 1.5 } });
    expect(set.isError).toBeFalsy();
    expect(foto.develop.exposure).toBe(1.5);

    const view = (await client.callTool({ name: 'photo_view', arguments: {} })) as {
      content: unknown[];
    };
    expect(view.content[0]).toEqual({
      type: 'image',
      data: PNG.toString('base64'),
      mimeType: 'image/png',
    });

    foto.develop.open = false;
    const refused = await client.callTool({ name: 'develop_set', arguments: { exposure: 0 } });
    expect(refused).toMatchObject({
      isError: true,
      content: [
        {
          text: 'error noPhoto: no photo is open\n{"hint":"photo.view"}\nhint: use the photo_view tool (photo.view)',
        },
      ],
    });
    goneWindowBridge(foto.bridge, 'photo');
    const down = await client.callTool({ name: 'develop_set', arguments: { exposure: 0 } });
    expect(down).toMatchObject({
      isError: true,
      content: [{ text: 'error noWindow: photo window is reloading or missing' }],
    });

    expect(foto.lines).toEqual([
      'foto.hello ok',
      'develop.set ok',
      'photo.view ok',
      'develop.set noPhoto',
      'develop.set noWindow',
    ]);
    await close();
    await closeOpenedEndpoint(opened);
    expect(existsSync(file!)).toBe(false);
  });

  it('an inline JPEG arrives as image content', async () => {
    const image: ApiImage = {
      data: Buffer.from([0xff, 0xd8, 0xff, 0xe0]).toString('base64'),
      mimeType: 'image/jpeg',
    };
    opened = createFoto(dir, () => ({ image, width: 1 })).open();
    await opened.opened;
    const { client, close } = await mcpClient();
    const view = await client.callTool({ name: 'photo_view', arguments: {} });
    expect(view.isError).toBeFalsy();
    expect(view.content).toEqual([
      { type: 'image', ...image },
      { type: 'text', text: JSON.stringify({ width: 1 }, null, 2) },
    ]);
    await close();
  });

  it('with no app running the tools stay listed and a call says how to start it', async () => {
    const { client, close } = await mcpClient();
    expect((await client.listTools()).tools).toHaveLength(2);
    const r = await client.callTool({ name: 'photo_view', arguments: {} });
    expect(JSON.stringify(r)).toContain('No running Foto app found');
    expect(JSON.stringify(r)).toContain('start one with `open Foto`, then retry');
    await close();
  });

  it('the two apps never see each other: other folders, and another kind in a shared one', async () => {
    for (const platform of ['darwin', 'linux', 'win32'] as const)
      expect(discoveryDir(FOTO, {}, platform, '/h')).not.toBe(
        discoveryDir(TWO_WINDOW_APP, {}, platform, '/h'),
      );
    // each ignores the other's override variable
    expect(discoveryDir(FOTO, { RENDER_RIFF_API: '/x' }, 'darwin', '/h')).toBe(
      '/h/.foto-test/instances',
    );

    const foto = createFoto(dir);
    opened = foto.open();
    await opened.opened;
    const shared = join(dir, 'instances');
    writeApiInstance(shared, {
      kind: TWO_WINDOW_APP.discoveryKind,
      version: 1,
      pid: process.ppid,
      socket: join(dir, 'rr.sock'),
      token: 't',
      projectRoot: '/p',
      worktreeRoot: null,
      appVersion: '0',
      apiVersion: 1,
      mode: 'dev',
      startedAt: 1,
    });
    const pids = (app: ApiAppIdentity) => listApiInstances(app, shared).map((i) => i.pid);
    expect(pids(FOTO)).toEqual([process.pid]);
    expect(pids(TWO_WINDOW_APP)).toEqual([process.ppid]);
  });
});
