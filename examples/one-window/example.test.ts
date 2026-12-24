/** The README's example: the same text as these files, and it works (main, preload and page). */
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { app } from 'electron';
import { bridgeConnection, createBridge } from 'app-mcp-bridge/mcp';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { IDENTITY, METHODS } from './api.js';

const HERE = import.meta.dirname;
const README = readFileSync(resolve(HERE, '../../README.md'), 'utf8');

describe('the README', () => {
  it.each(['api.ts', 'main.ts', 'preload.ts', 'window.ts', 'mcp.ts'])('shows %s as it is', (f) => {
    const code = readFileSync(join(HERE, f), 'utf8');
    expect(README.includes(`\`\`\`ts\n${code}\`\`\``), `copy ${f} into README.md`).toBe(true);
  });
});

describe('the example', () => {
  let dir = '';
  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'foto-ex-'));
    vi.stubEnv('FOTO_API_DIR', dir);
    vi.stubEnv('FOTO_API', '1'); // the fake app says it is packaged
    vi.spyOn(console, 'log').mockImplementation(() => {});
    await import('./main.js');
    await import('./preload.js');
    await import('./window.js');
    await vi.waitFor(() => expect(readdirSync(dir)).toEqual([`${process.pid}.json`]));
  });
  afterAll(() => {
    app.emit('will-quit');
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    rmSync(dir, { recursive: true, force: true });
  });

  it('answers from main and from the window, and removes its file on quit', async () => {
    const conn = bridgeConnection(
      createBridge({
        identity: IDENTITY,
        app: { catalogue: METHODS },
        cwd: '/',
        env: { FOTO_API_DIR: dir },
      }),
    );
    expect((await conn.hello()).methods.map((m) => m.name)).toEqual(['app.info', 'exposure.set']);
    expect(await conn.call('app.info', {})).toEqual({ version: '1.2.3' });
    expect(await conn.call('exposure.set', { stops: 1.5 })).toEqual({ stops: 1.5 });
    await expect(conn.call('exposure.set', { stops: 9 })).rejects.toMatchObject({
      code: 'invalid',
      data: { path: ['stops'] },
    });
    conn.close();
    app.emit('will-quit');
    expect(readdirSync(dir)).toEqual([]);
  });
});
