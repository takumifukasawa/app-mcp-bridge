/**
 * An app and an MCP server of different versions meet on one machine. Each published version below
 * (a devDependency under an alias, installed by `npm ci`) is paired with the sources, once as the
 * app and once as the MCP server, over a real socket and a real discovery file in a temp folder.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import * as contract010 from 'bridge-0.1.0/contract';
import * as host010 from 'bridge-0.1.0/host';
import * as mcp010 from 'bridge-0.1.0/mcp';
import * as contract012 from 'bridge-0.1.2/contract';
import * as host012 from 'bridge-0.1.2/host';
import * as mcp012 from 'bridge-0.1.2/mcp';
import * as contract020 from 'bridge-0.2.0/contract';
import * as host020 from 'bridge-0.2.0/host';
import * as mcp020 from 'bridge-0.2.0/mcp';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as contractSrc from '../src/contract/index.js';
import type { ApiMethodSpec } from '../src/contract/index.js';
import * as hostSrc from '../src/host/index.js';
import type { ApiAppIdentity, OpenedEndpoint } from '../src/host/index.js';
import * as mcpSrc from '../src/mcp/index.js';
import type { McpApp } from '../src/mcp/index.js';

// real sockets on a machine that may be busy with other work
vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

/** What an app uses of its version. */
type AppSide = Pick<typeof contractSrc, 'createApiError'> &
  Pick<
    typeof hostSrc,
    | 'closeOpenedEndpoint'
    | 'createApiRouter'
    | 'helloOf'
    | 'openApiEndpoint'
    | 'registerMainApiHandler'
    | 'routeApiCall'
  >;
/** What the program behind the AI client uses of its version. */
type McpSide = Pick<typeof mcpSrc, 'bridgeConnection' | 'createBridge' | 'createMcpServer'>;

type Version = {
  readonly name: string;
  readonly app: AppSide;
  readonly mcp: McpSide;
  /** Whether it knows the inline `image` of a result (since 0.1.1); before, only `png` and `path`. */
  readonly inlineImage: boolean;
};

const SOURCES: Version = {
  name: 'the sources',
  app: { ...contractSrc, ...hostSrc },
  mcp: mcpSrc,
  inlineImage: true,
};

const PUBLISHED: readonly Version[] = [
  { name: '0.1.0', app: { ...contract010, ...host010 }, mcp: mcp010, inlineImage: false },
  { name: '0.1.2', app: { ...contract012, ...host012 }, mcp: mcp012, inlineImage: true },
  { name: '0.2.0', app: { ...contract020, ...host020 }, mcp: mcp020, inlineImage: true },
];

const PAIRS = PUBLISHED.flatMap((old) => [
  { app: SOURCES, mcp: old },
  { app: old, mcp: SOURCES },
]).map((p) => ({ ...p, title: `app: ${p.app.name}, MCP server: ${p.mcp.name}` }));

const APP: ApiAppIdentity = {
  id: 'compat-test',
  displayName: 'Compat',
  discoveryKind: 'compat-instance',
  socketPrefix: 'compattest',
  helloMethod: 'compat.hello',
  env: {
    dir: 'COMPAT_API',
    endpoint: 'COMPAT_API_ENDPOINT',
    refuse: 'COMPAT_API_REFUSE',
    testRun: 'COMPAT_TEST',
  },
  endpointSwitch: '--compat-api',
  startCommand: 'open Compat',
};

const NO_PARAMS = { type: 'object', properties: {}, additionalProperties: false };

const view = (name: string): ApiMethodSpec<'main'> => ({
  name,
  target: 'main',
  traits: { access: 'read' },
  summary: 'A picture.',
  params: NO_PARAMS,
  result: { type: 'object' },
  resultKind: 'image',
});

/** The methods both sides know. */
const SHARED: readonly ApiMethodSpec<'main'>[] = [
  {
    name: 'level.get',
    target: 'main',
    traits: { access: 'read' },
    summary: 'The level.',
    params: NO_PARAMS,
    result: { type: 'object' },
  },
  {
    name: 'level.set',
    target: 'main',
    traits: { access: 'write', undo: 'app', effects: [] },
    summary: 'Change the level.',
    params: {
      type: 'object',
      properties: { level: { type: 'number' } },
      additionalProperties: false,
    },
    result: { type: 'object' },
  },
  view('view.png'),
  view('view.image'),
];

/** A method only the app has: the MCP server was built before it. */
const APP_ONLY: ApiMethodSpec<'main'> = {
  name: 'extra.echo',
  target: 'main',
  traits: { access: 'read' },
  summary: 'Gives its params back.',
  params: { type: 'object' },
  result: { type: 'object' },
};

const MCP: McpApp = {
  serverName: 'compat',
  serverVersion: '1.0.0',
  displayName: APP.displayName,
  catalogue: SHARED,
  notTools: [APP.helloMethod],
};

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47]).toString('base64');
const JPEG = {
  data: Buffer.from([0xff, 0xd8, 0xff, 0xe0]).toString('base64'),
  mimeType: 'image/jpeg',
} as const;

/** The running app, built from one version. */
function openApp(v: AppSide, dir: string): { state: { level: number }; opened: OpenedEndpoint } {
  const state = { level: 1 };
  const router = v.createApiRouter<never>({
    methods: [...SHARED, APP_ONLY],
    callWindow: () => Promise.reject(new Error('no window')),
  });
  v.registerMainApiHandler(router, 'level.get', () => ({ ...state }));
  v.registerMainApiHandler(router, 'level.set', (params) => {
    const { level } = params as { level: number };
    if (level > 10)
      throw v.createApiError('tooHigh', 'the level ends at 10', { max: 10, hint: 'level.get' });
    state.level = level;
    return { ...state };
  });
  v.registerMainApiHandler(router, 'view.png', () => ({ png: PNG, width: 1 }));
  v.registerMainApiHandler(router, 'view.image', () => ({ image: JPEG, width: 1 }));
  v.registerMainApiHandler(router, 'extra.echo', (params) => ({ got: params }));
  const opened = v.openApiEndpoint({
    identity: APP,
    dir,
    hello: () =>
      v.helloOf(router, { name: APP.id, version: '1.0.0', mode: 'packaged', apiVersion: 1 }),
    dispatch: (method, params) => v.routeApiCall(router, method, params),
    describe: () => ({
      projectRoot: '/project',
      worktreeRoot: null,
      appVersion: '1.0.0',
      apiVersion: 1,
      mode: 'packaged',
    }),
    log: () => {},
  });
  return { state, opened };
}

/** The MCP server of one version with a client on it; `conn` is its line to the app. */
async function openMcp(v: McpSide, dir: string) {
  const conn = v.bridgeConnection(
    v.createBridge({ identity: APP, app: MCP, cwd: '/', env: { [APP.env.dir]: dir } }),
  );
  const [a, b] = InMemoryTransport.createLinkedPair();
  await v.createMcpServer(MCP, conn).connect(a);
  const client = new Client({ name: 'test', version: '0' });
  await client.connect(b);
  return { client, conn };
}

const json = (v: unknown) => ({ type: 'text', text: JSON.stringify(v, null, 2) });

it.each(PUBLISHED)('the alias of $name holds that version', ({ name }) => {
  const manifest = createRequire(import.meta.url)(`bridge-${name}/package.json`) as object;
  expect(manifest).toMatchObject({ name: 'app-mcp-bridge', version: name });
});

describe.each(PAIRS)('$title', ({ app, mcp }) => {
  let root = '';
  let running: ReturnType<typeof openApp>;
  let side: Awaited<ReturnType<typeof openMcp>>;

  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), 'compat-'));
    const dir = join(root, 'instances');
    running = openApp(app.app, dir);
    expect(await running.opened.opened).toBe(join(dir, `${process.pid}.json`));
    side = await openMcp(mcp.mcp, dir);
  });
  afterEach(async () => {
    await side.client.close();
    side.conn.close();
    await app.app.closeOpenedEndpoint(running.opened);
    rmSync(root, { recursive: true, force: true });
  });

  const call = (name: string, args: Record<string, unknown> = {}) =>
    side.client.callTool({ name, arguments: args });

  it('finds the app by its discovery file; the hello lists every method', async () => {
    const hello = await side.conn.hello();
    expect(hello.app).toEqual({ name: APP.id, version: '1.0.0', mode: 'packaged' });
    expect(hello.apiVersion).toBe(1);
    expect(hello.methods).toEqual(
      [...SHARED, APP_ONLY].map((m) => ({ name: m.name, hash: expect.any(String) })),
    );
    const { tools } = await side.client.listTools();
    expect(tools.map((t) => [t.name, t.annotations?.readOnlyHint])).toEqual([
      ['level_get', true],
      ['level_set', false],
      ['view_png', true],
      ['view_image', true],
      ['extra_echo', undefined],
    ]);
  });

  it('reads and writes', async () => {
    expect((await call('level_get')).content).toEqual([json({ level: 1 })]);
    const set = await call('level_set', { level: 5 });
    expect(set.isError).toBeFalsy();
    expect(set.content).toEqual([json({ level: 5 })]);
    expect(running.state.level).toBe(5);
    expect((await call('level_get')).content).toEqual([json({ level: 5 })]);
  });

  it('a refusal keeps its code and data', async () => {
    await expect(side.conn.call('level.set', { level: 11 })).rejects.toMatchObject({
      code: 'tooHigh',
      message: 'the level ends at 10',
      data: { max: 10, hint: 'level.get' },
    });
    expect(await call('level_set', { level: 11 })).toMatchObject({
      isError: true,
      content: [
        {
          text: 'error tooHigh: the level ends at 10\n{"max":10,"hint":"level.get"}\nhint: use the level_get tool (level.get)',
        },
      ],
    });
    // the package's own refusals
    await expect(side.conn.call('level.set', { levle: 2 })).rejects.toMatchObject({
      code: 'invalid',
      data: { path: ['levle'] },
    });
    await expect(side.conn.call('level.gone')).rejects.toMatchObject({ code: 'unknownMethod' });
    expect(running.state.level).toBe(1);
  });

  it('a `png` arrives as image content', async () => {
    expect((await call('view_png')).content).toEqual([
      { type: 'image', data: PNG, mimeType: 'image/png' },
      json({ width: 1 }),
    ]);
  });

  it(`an inline \`image\` arrives as ${mcp.inlineImage ? 'image content' : 'text'}`, async () => {
    const shown = await call('view_image');
    expect(shown.isError).toBeFalsy();
    // the app side only passes it on; an MCP server of 0.1.0 prints it (CHANGELOG, 0.1.1)
    expect(shown.content).toEqual(
      mcp.inlineImage
        ? [{ type: 'image', ...JPEG }, json({ width: 1 })]
        : [json({ image: JPEG, width: 1 })],
    );
  });

  it('a method the MCP server does not know is a pass-through tool', async () => {
    const { tools } = await side.client.listTools();
    const tool = tools.find((t) => t.name === 'extra_echo');
    expect(tool?.description).toBe('extra.echo (Compat API method)');
    expect(tool?.inputSchema).toEqual({ type: 'object', additionalProperties: true });
    const echoed = await call('extra_echo', { a: [1, { b: 'c' }] });
    expect(echoed.isError).toBeFalsy();
    expect(echoed.content).toEqual([json({ got: { a: [1, { b: 'c' }] } })]);
  });
});
