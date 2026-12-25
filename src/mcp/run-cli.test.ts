/**
 * `runCli` in a process of its own, its output read through a pipe. Writes to a pipe are
 * asynchronous on macOS, so exiting right after them cut the output at what the pipe holds.
 *
 * The child runs the sources as plain JavaScript, compiled here: a build may be missing or old.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve as resolvePath } from 'node:path';
import type { Readable } from 'node:stream';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { writeApiInstance } from '../host/discovery.js';
import { ONE_WINDOW_APP, ONE_WINDOW_MCP } from '../../test/fixtures/one-window-app.js';
import type { CliApp } from './run-cli.js';

const CLI: CliApp = { bin: 'foto-mcp', identity: ONE_WINDOW_APP, app: ONE_WINDOW_MCP };
/** Far more than a pipe holds (64 KB). */
const BIG = 'x'.repeat(1024 * 1024);

const SRC = resolvePath(import.meta.dirname, '..');
/** Inside the repository, so that the compiled files find the MCP SDK. */
const compiled = resolvePath(SRC, `../node_modules/.cache/app-mcp-bridge/run-cli-${process.pid}`);

function compileSources(): void {
  for (const f of readdirSync(SRC, { recursive: true, encoding: 'utf8' })) {
    if (!f.endsWith('.ts') || f.endsWith('.test.ts')) continue;
    const { outputText } = ts.transpileModule(readFileSync(join(SRC, f), 'utf8'), {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
    });
    const to = join(compiled, f.replace(/\.ts$/, '.js'));
    mkdirSync(dirname(to), { recursive: true });
    writeFileSync(to, outputText);
  }
}

let dir = '';
let server: Server;
const children: ChildProcess[] = [];

/** The fake app: `big` answers 1 MB, `bigError` fails with 1 MB of details. */
beforeAll(async () => {
  compileSources();
  dir = mkdtempSync(join(tmpdir(), 'run-cli-'));
  const socket =
    process.platform === 'win32' ? `\\\\.\\pipe\\run-cli-test-${process.pid}` : join(dir, 's.sock');
  const answer = (method: string): object => {
    if (method === 'foto.hello') return { result: { methods: [] } };
    if (method === 'big') return { result: { text: BIG } };
    return { error: { code: -32000, message: 'no', data: { code: 'refused', text: BIG } } };
  };
  server = createServer((s) => {
    let buf = '';
    s.setEncoding('utf8');
    s.on('error', () => {});
    s.on('data', (t: string) => {
      buf += t;
      let i: number;
      while ((i = buf.indexOf('\n')) >= 0) {
        const req = JSON.parse(buf.slice(0, i)) as { id: number; method: string };
        buf = buf.slice(i + 1);
        s.write(`${JSON.stringify({ jsonrpc: '2.0', id: req.id, ...answer(req.method) })}\n`);
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(socket, resolve));
  writeApiInstance(join(dir, 'instances'), {
    kind: CLI.identity.discoveryKind,
    version: 1,
    pid: process.pid,
    socket,
    token: 't',
    appVersion: '0',
    apiVersion: 1,
    mode: 'dev',
    startedAt: 0,
  });
});
afterEach(() => {
  for (const c of children.splice(0)) c.kill('SIGKILL');
});
afterAll(() => {
  server.close();
  rmSync(dir, { recursive: true, force: true });
  rmSync(compiled, { recursive: true, force: true });
});

const start = (...args: string[]) => startCli(CLI, 'instances', ...args);

/** `instances`: the folder of the discovery files, in `dir`. */
function startCli(cli: CliApp, instances: string, ...args: string[]) {
  const code = `import { runCli } from ${JSON.stringify(pathToFileURL(join(compiled, 'mcp/run-cli.js')).href)};
runCli(${JSON.stringify(cli)}, ${JSON.stringify(args)});`;
  const child = spawn(process.execPath, ['--input-type=module', '--eval', code], {
    env: { ...process.env, FOTO_API: join(dir, instances) },
    stdio: 'pipe',
  });
  children.push(child);
  const exit = new Promise<number | string | null>((resolve) =>
    child.once('exit', (c, signal) => resolve(c ?? signal)),
  );
  return { child, exit };
}

/** All of `stream`, by a reader that takes its first chunk and then pauses. */
async function readSlowly(stream: Readable): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const c of stream) {
    chunks.push(c as Buffer);
    if (chunks.length === 1) await sleep(300);
  }
  return Buffer.concat(chunks).toString('utf8');
}

// each test starts a Node that loads the MCP SDK: over 5 s (the default limit) on a loaded machine
describe('the command line through a pipe', { timeout: 30_000 }, () => {
  it('a 1 MB result arrives whole at a slow reader, exit 0', async () => {
    const { child, exit } = start('--call', 'big');
    const [out, err] = await Promise.all([readSlowly(child.stdout), readSlowly(child.stderr)]);
    expect(err).toBe('');
    expect(out.length).toBe(`${JSON.stringify({ text: BIG }, null, 2)}\n`.length);
    expect(JSON.parse(out)).toEqual({ text: BIG });
    expect(await exit).toBe(0);
  });

  it('a 1 MB error arrives whole on stderr, exit 1', async () => {
    const { child, exit } = start('--call', 'fail');
    const [out, err] = await Promise.all([readSlowly(child.stdout), readSlowly(child.stderr)]);
    expect(out).toBe('');
    expect(err.length).toBeGreaterThan(BIG.length);
    expect(err.endsWith('\n')).toBe(true);
    expect(await exit).toBe(1);
  });

  it('a reader that closes early (| head) ends it: no stack trace, the code of the call', async () => {
    const { child, exit } = start('--call', 'big');
    child.stdout.once('data', () => child.stdout.destroy());
    expect(await readSlowly(child.stderr)).toBe('');
    expect(await exit).toBe(0);
  });

  it('the same with stderr closed early (2>&1 | head): exit 1', async () => {
    const { child, exit } = start('--call', 'fail');
    child.stderr.once('data', () => child.stderr.destroy());
    expect(await exit).toBe(1);
  });

  it('a wrong argument: usage on stderr, exit 2', async () => {
    const { child, exit } = start('--nope');
    expect(await readSlowly(child.stderr)).toContain('unexpected argument: --nope');
    expect(await exit).toBe(2);
  });

  it('several apps: --call names --instance, also for an app with the choose tool', async () => {
    for (const pid of [process.pid, process.ppid])
      writeApiInstance(join(dir, 'two'), {
        kind: CLI.identity.discoveryKind,
        version: 1,
        pid,
        socket: join(dir, 'none.sock'),
        token: 't',
        appVersion: '0',
        apiVersion: 1,
        mode: 'dev',
        startedAt: pid,
      });
    const cli = { ...CLI, app: { ...CLI.app, chooseTool: true } };
    const { child, exit } = startCli(cli, 'two', '--call', 'big');
    const err = await readSlowly(child.stderr);
    expect(err).toContain('choose one with --instance <pid>');
    expect(err).not.toContain('choose_app');
    expect(await exit).toBe(1);
  });

  it('serves MCP over stdio until stdin closes', async () => {
    const { child, exit } = start();
    const init = {
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2025-03-26',
        capabilities: {},
        clientInfo: { name: 'test', version: '0' },
      },
    };
    child.stdin.write(`${JSON.stringify(init)}\n`);
    const first = await new Promise<string>((resolve) =>
      child.stdout.once('data', (d: Buffer) => resolve(d.toString('utf8'))),
    );
    expect(JSON.parse(first)).toMatchObject({ id: 1, result: { serverInfo: { name: 'foto' } } });
    expect(child.exitCode).toBeNull();
    child.stdin.end();
    expect(await exit).toBe(0);
  });
});
