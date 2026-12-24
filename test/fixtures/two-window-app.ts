/**
 * Example app 1: an editor with two windows, an effect and error codes of its own, and projects
 * kept in git worktrees. The names are those of a real app, so the tests also pin what it puts on
 * disk and on the wire.
 */
import {
  API_BASE_ERROR_CODES,
  API_BASE_METHOD_EFFECTS,
  type ApiMethodSpec,
} from '../../src/contract/index.js';
import type { ApiAppIdentity } from '../../src/host/index.js';
import { toolName, type McpApp } from '../../src/mcp/index.js';
import { TWO_WINDOW_METHODS } from './two-window-methods.js';

export type TwoWindowRole = 'editor' | 'output';

/** `writesProject` is the app's own effect: it rewrites the project's settings file. */
export const TWO_WINDOW_EFFECTS = ['writesProject', ...API_BASE_METHOD_EFFECTS] as const;
export type TwoWindowEffect = (typeof TWO_WINDOW_EFFECTS)[number];

export type TwoWindowMethodSpec = ApiMethodSpec<TwoWindowRole | 'main', TwoWindowEffect>;

export const TWO_WINDOW_ERROR_CODES = [
  ...API_BASE_ERROR_CODES,
  'unknownCommand',
  'noEditor',
  'noOutput',
  'relaunching',
] as const;

export const TWO_WINDOW_APP = {
  id: 'render-riff',
  displayName: 'Render Riff',
  discoveryKind: 'render-riff-instance',
  socketPrefix: 'rr',
  helloMethod: 'rr.hello',
  env: {
    dir: 'RENDER_RIFF_API',
    endpoint: 'RENDER_RIFF_API_ENDPOINT',
    refuse: 'RENDER_RIFF_API_REFUSE',
    testRun: 'RENDER_RIFF_E2E',
  },
  endpointSwitch: '--render-riff-api',
  startCommand: 'npm run dev:bg',
  startNote: 'background mode',
} as const satisfies ApiAppIdentity;

export const TWO_WINDOW_MCP: McpApp = {
  serverName: TWO_WINDOW_APP.id,
  serverVersion: '0.0.0',
  displayName: TWO_WINDOW_APP.displayName,
  catalogue: TWO_WINDOW_METHODS,
  notTools: [TWO_WINDOW_APP.helloMethod],
  toolNotes: { 'commands.run': ' Commands that only open a panel return no result.' },
  refusalHint: (data) =>
    data['refusal'] === 'timeline-driven' && typeof data['hint'] === 'string'
      ? `the timeline holds this field; key it with the ${toolName(data['hint'])} tool`
      : null,
  rereadMethod: 'scene.get',
};
