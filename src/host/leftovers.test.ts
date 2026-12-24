import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { ONE_WINDOW_APP } from '../../test/fixtures/one-window-app.js';
import { apiSocketPath, writeApiInstance } from './discovery.js';
import { removeApiLeftovers } from './leftovers.js';

const APP = { ...ONE_WINDOW_APP, id: 'left-test', socketPrefix: 'lefttest' };
// above every default pid_max, never a live process
const DEAD = 4_206_649;
const DEAD_UNLISTED = 4_206_650;

it('removes what dead instances left and keeps a running one', { timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'leftovers-'));
  const write = (pid: number) => {
    const socket = apiSocketPath(APP, pid);
    const file = writeApiInstance(dir, {
      kind: APP.discoveryKind,
      version: 1,
      pid,
      socket,
      token: 'secret',
      appVersion: '1.0.0',
      apiVersion: 1,
      mode: 'packaged',
      startedAt: 1,
    });
    return { file, socket };
  };
  const dead = write(DEAD);
  const live = write(process.ppid); // a running process that is not this one
  const own = write(process.pid);
  const unlisted = apiSocketPath(APP, DEAD_UNLISTED);
  const sockets = process.platform === 'win32' ? [] : [dead.socket, unlisted];
  for (const s of sockets) writeFileSync(s, '');
  const server = createServer();
  await new Promise<void>((r) => server.listen(live.socket, r));
  const log: string[] = [];
  try {
    await removeApiLeftovers(APP, { dir, log: (l) => log.push(l) });
    expect(existsSync(dead.file)).toBe(false);
    expect(sockets.filter((s) => existsSync(s))).toEqual([]);
    expect(existsSync(live.file)).toBe(true);
    if (process.platform !== 'win32') expect(existsSync(live.socket)).toBe(true);
    expect(existsSync(own.file)).toBe(true);
    expect(log).toHaveLength(1);
    expect(log[0]).not.toContain('secret');
    await removeApiLeftovers(APP, { dir: join(dir, 'missing') }); // nothing there: fine
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
    for (const s of sockets) rmSync(s, { force: true });
    rmSync(dir, { recursive: true, force: true });
  }
});
