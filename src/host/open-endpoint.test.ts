/** The discovery file of an opened endpoint: its exact fields and order, and its removal. */
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { ONE_WINDOW_APP } from '../../test/fixtures/one-window-app.js';
import { TWO_WINDOW_APP } from '../../test/fixtures/two-window-app.js';
import { socketAnswers, type ApiInstance } from './discovery.js';
import type { ApiAppIdentity } from './identity.js';
import {
  closeOpenedEndpoint,
  openApiEndpoint,
  type ApiInstanceInfo,
  type OpenedEndpoint,
} from './open-endpoint.js';

let dir = '';
let opened: OpenedEndpoint | null = null;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'open-ep-'));
});
afterEach(async () => {
  if (opened) await closeOpenedEndpoint(opened);
  opened = null;
  rmSync(dir, { recursive: true, force: true });
});

async function open(identity: ApiAppIdentity, info: ApiInstanceInfo) {
  const log: string[] = [];
  opened = openApiEndpoint({
    identity,
    dir: join(dir, 'instances'),
    hello: () => null,
    dispatch: async () => null,
    describe: () => info,
    log: (l) => log.push(l),
  });
  const file = (await opened.opened)!;
  const text = readFileSync(file, 'utf8');
  return { file, text, inst: JSON.parse(text) as ApiInstance, log: log.join('\n') };
}

it('writes the fields of an app with projects in a fixed order, and removes the file', async () => {
  const { file, text, inst, log } = await open(TWO_WINDOW_APP, {
    projectRoot: '/work/proj',
    worktreeRoot: null,
    appVersion: '9.9.9',
    apiVersion: 1,
    mode: 'dev',
  });
  expect(inst.token).toMatch(/^[0-9a-f]{64}$/);
  expect(inst.socket).toContain(
    process.platform === 'win32' ? 'render-riff-' : `rr-${process.pid}.sock`,
  );
  expect(text).toBe(`{
  "kind": "render-riff-instance",
  "version": 1,
  "pid": ${process.pid},
  "socket": ${JSON.stringify(inst.socket)},
  "token": "${inst.token}",
  "projectRoot": "/work/proj",
  "worktreeRoot": null,
  "appVersion": "9.9.9",
  "apiVersion": 1,
  "mode": "dev",
  "startedAt": ${inst.startedAt}
}
`);
  expect(log).toContain(`[api] listening (discovery ${file})`);
  expect(log).not.toContain(inst.token);
  await closeOpenedEndpoint(opened!);
  expect(existsSync(file)).toBe(false);
  expect(existsSync(inst.socket)).toBe(false);
});

it('leaves the roots out for an app that has none', async () => {
  const { inst } = await open(ONE_WINDOW_APP, {
    appVersion: '1.0.0',
    apiVersion: 1,
    mode: 'packaged',
  });
  expect(Object.keys(inst)).toEqual([
    'kind',
    'version',
    'pid',
    'socket',
    'token',
    'appVersion',
    'apiVersion',
    'mode',
    'startedAt',
  ]);
});

it('writes the label an app gives', async () => {
  const { inst } = await open(ONE_WINDOW_APP, {
    appVersion: '1.0.0',
    apiVersion: 1,
    mode: 'packaged',
    label: 'left screen',
  });
  expect(inst.label).toBe('left screen');
});

it('closed while it is opening: resolves when nothing listens any more', async () => {
  const log: string[] = [];
  const opening = openApiEndpoint({
    identity: ONE_WINDOW_APP,
    dir: join(dir, 'instances'),
    hello: () => null,
    dispatch: async () => null,
    describe: () => ({ appVersion: '1.0.0', apiVersion: 1, mode: 'packaged' }),
    log: (l) => log.push(l),
  });
  let settled = false;
  void opening.opened.then(() => (settled = true));
  await Promise.all([closeOpenedEndpoint(opening), closeOpenedEndpoint(opening)]);
  expect(settled).toBe(true); // it does not go on to listen later
  expect(await opening.opened).toBeNull();
  expect(await socketAnswers(opening.socket)).toBe(false);
  expect(existsSync(join(dir, 'instances'))).toBe(false);
  expect(opening.failure).toBeUndefined();
  expect(log).toEqual([]);
}, 60_000);
