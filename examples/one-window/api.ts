// api.ts: what the app is called and what it can do. Imported by all the other files.
import type { ApiMethodSpec } from 'app-mcp-bridge/contract';
import type { ApiAppIdentity } from 'app-mcp-bridge/host';

export const IDENTITY: ApiAppIdentity = {
  id: 'foto', // ~/.foto/instances/<pid>.json
  displayName: 'Foto',
  discoveryKind: 'foto-instance',
  socketPrefix: 'foto',
  helloMethod: 'foto.hello',
  env: {
    dir: 'FOTO_API_DIR',
    endpoint: 'FOTO_API',
    refuse: 'FOTO_API_REFUSE',
    testRun: 'FOTO_TEST',
  },
  endpointSwitch: '--foto-api',
  startCommand: 'open -a Foto --args --foto-api',
};

export const API_VERSION = 1;

export const METHODS: readonly ApiMethodSpec<'photo' | 'main'>[] = [
  {
    name: 'app.info',
    target: 'main', // answered by the main process
    traits: { access: 'read' },
    summary: 'The version of the app.',
    params: { type: 'object', properties: {}, additionalProperties: false },
    result: { type: 'object', properties: { version: { type: 'string' } } },
  },
  {
    name: 'exposure.set',
    target: 'photo', // answered by the window with this role
    traits: { access: 'write', undo: 'app', effects: [] },
    summary: 'Set the exposure of the open photo, in stops (-5 to 5). One undo step.',
    params: {
      type: 'object',
      required: ['stops'],
      properties: { stops: { type: 'number', minimum: -5, maximum: 5 } },
      additionalProperties: false,
    },
    result: { type: 'object', properties: { stops: { type: 'number' } } },
  },
];
