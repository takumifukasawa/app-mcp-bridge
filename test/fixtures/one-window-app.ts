/** Example app 2: a photo editor with one window and no projects. */
import type { ApiMethodSpec } from '../../src/contract/index.js';
import type { ApiAppIdentity } from '../../src/host/index.js';
import type { McpApp } from '../../src/mcp/index.js';

export const ONE_WINDOW_APP: ApiAppIdentity = {
  id: 'foto-test',
  displayName: 'Foto',
  discoveryKind: 'foto-instance',
  socketPrefix: 'fototest',
  helloMethod: 'foto.hello',
  env: {
    dir: 'FOTO_API',
    endpoint: 'FOTO_API_ENDPOINT',
    refuse: 'FOTO_API_REFUSE',
    testRun: 'FOTO_TEST',
  },
  endpointSwitch: '--foto-api',
  startCommand: 'open Foto',
};

export const ONE_WINDOW_METHODS: readonly ApiMethodSpec<'photo' | 'main'>[] = [
  {
    name: 'photo.view',
    target: 'main',
    traits: { access: 'read' },
    summary: 'The photo as shown.',
    params: { type: 'object', properties: {}, additionalProperties: false },
    result: { type: 'object' },
    resultKind: 'image',
  },
  {
    name: 'develop.set',
    target: 'photo',
    traits: { access: 'write', undo: 'app', effects: [] },
    summary: 'Change one setting.',
    params: {
      type: 'object',
      properties: { exposure: { type: 'number' } },
      additionalProperties: false,
    },
    result: { type: 'object' },
  },
];

export const ONE_WINDOW_MCP: McpApp = {
  serverName: 'foto',
  serverVersion: '1.0.0',
  displayName: ONE_WINDOW_APP.displayName,
  catalogue: ONE_WINDOW_METHODS,
  notTools: [ONE_WINDOW_APP.helloMethod],
};
