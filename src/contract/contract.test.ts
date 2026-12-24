import { describe, expect, it } from 'vitest';
import {
  createApiError,
  isApiCall,
  isApiError,
  isApiReply,
  methodTable,
  rpcCodeFor,
  toApiErrorBody,
  type ApiMethodSpec,
  type ApiMethodTraits,
} from './contract.js';

import {
  TWO_WINDOW_EFFECTS,
  TWO_WINDOW_ERROR_CODES as CODES,
  type TwoWindowMethodSpec,
} from '../../test/fixtures/two-window-app.js';
import { TWO_WINDOW_METHODS as API_METHODS } from '../../test/fixtures/two-window-methods.js';

describe('the contract', () => {
  it('an ApiError carries its stable code through toApiErrorBody', () => {
    const e = createApiError('invalid', 'bad op', { path: ['ops', 0] });
    expect(isApiError(e)).toBe(true);
    expect(toApiErrorBody(e)).toEqual({
      code: 'invalid',
      message: 'bad op',
      data: { path: ['ops', 0] },
    });
  });

  it('anything else becomes internal', () => {
    expect(toApiErrorBody(new Error('boom'))).toEqual({ code: 'internal', message: 'boom' });
    expect(toApiErrorBody('x')).toEqual({ code: 'internal', message: 'x' });
    expect(isApiError({ apiError: { code: 'nope', message: '' } }, CODES)).toBe(false);
  });

  it('guards calls and replies', () => {
    expect(isApiCall({ id: 1, method: 'rr.status', params: {} })).toBe(true);
    expect(isApiCall({ id: 1.5, method: 'x' })).toBe(false);
    expect(isApiReply({ id: 1, ok: true, result: null })).toBe(true);
    expect(isApiReply({ id: 1, ok: false, error: { code: 'busy', message: 'drag' } }, CODES)).toBe(
      true,
    );
    expect(isApiReply({ id: 1, ok: false, error: { code: 'weird', message: '' } }, CODES)).toBe(
      false,
    );
    // without a list any code passes: an app adds its own
    expect(isApiReply({ id: 1, ok: false, error: { code: 'weird', message: '' } })).toBe(true);
  });

  it('maps codes to JSON-RPC numbers', () => {
    expect(rpcCodeFor('parse')).toBe(-32700);
    expect(rpcCodeFor('unknownMethod')).toBe(-32601);
    expect(rpcCodeFor('invalid')).toBe(-32602);
    expect(rpcCodeFor('busy')).toBe(-32000);
  });

  it('the catalogue has the core methods once each', () => {
    const t = methodTable(API_METHODS);
    expect(t.get('rr.hello')?.target).toBe('main');
    expect(t.get('rr.status')?.target).toBe('main');
    expect(() => methodTable([...API_METHODS, API_METHODS[0]!])).toThrow(/twice/);
  });
});

describe('method traits', () => {
  it('names only effects the app lists, each once', () => {
    for (const { name, traits } of API_METHODS) {
      const effects = traits.effects ?? [];
      expect(new Set(effects).size, name).toBe(effects.length);
      for (const e of effects) expect(TWO_WINDOW_EFFECTS, name).toContain(e);
    }
  });

  it('types: traits are required, and undo + effects on a write', () => {
    const base = { name: 'x', target: 'main', summary: '', params: {}, result: {} } as const;
    const read: ApiMethodSpec = { ...base, traits: { access: 'read' } };
    const write: ApiMethodSpec = {
      ...base,
      traits: { access: 'write', undo: 'none', effects: [] },
    };
    // @ts-expect-error a method without traits
    const noTraits: ApiMethodSpec = { ...base };
    // @ts-expect-error a write without undo
    const noUndo: ApiMethodTraits = { access: 'write', effects: [] };
    // @ts-expect-error a write without effects
    const noEffects: ApiMethodTraits = { access: 'write', undo: 'none' };
    // @ts-expect-error an unknown effect
    const badEffect: ApiMethodTraits = { access: 'write', undo: 'none', effects: ['nope'] };
    expect([read, write, noTraits, noUndo, noEffects, badEffect]).toHaveLength(6);
  });

  it('types: an app adds its own effects, and only those', () => {
    const own: TwoWindowMethodSpec['traits'] = {
      access: 'write',
      undo: 'none',
      effects: ['writesProject', 'live'],
    };
    // @ts-expect-error not one of the package's effects
    const base: ApiMethodTraits = { access: 'write', undo: 'none', effects: ['writesProject'] };
    // @ts-expect-error not one of the app's effects
    const typo: TwoWindowMethodSpec['traits'] = { access: 'read', effects: ['writesProjct'] };
    expect([own, base, typo]).toHaveLength(3);
  });
});
