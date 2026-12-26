// edit-methods.ts: part of METHODS in api.ts. The write asks for the seq of what the client has read
import type { ApiMethodSpec } from 'app-mcp-bridge/contract';

export const EDIT_METHODS: readonly ApiMethodSpec<'photo'>[] = [
  {
    name: 'exposure.get',
    target: 'photo',
    traits: { access: 'read' },
    summary: 'The exposure of the open photo, and the `seq` to send with the next write.',
    params: { type: 'object', properties: {}, additionalProperties: false },
    result: { type: 'object' },
  },
  {
    name: 'exposure.set',
    target: 'photo',
    traits: { access: 'write', undo: 'app', effects: [] },
    summary: 'Set the exposure in stops (-5 to 5). On `conflict`, read again before you retry.',
    params: {
      type: 'object',
      required: ['stops', 'seq'],
      properties: {
        stops: { type: 'number', minimum: -5, maximum: 5 },
        seq: { type: 'integer', description: 'The `seq` of the last answer you have read.' },
      },
      additionalProperties: false,
    },
    result: { type: 'object' },
  },
];
