import { describe, expect, it } from 'vitest';
import { TWO_WINDOW_METHODS as API_METHODS } from '../../test/fixtures/two-window-methods.js';
import { TWO_WINDOW_MCP } from '../../test/fixtures/two-window-app.js';
import {
  buildTools,
  formatError,
  formatResult,
  listedTool,
  methodOfTool,
  toolName,
} from './tools.js';

describe('buildTools', () => {
  it('one tool per method of the list, none for rr.hello', () => {
    const names = API_METHODS.map((m) => m.name);
    const tools = buildTools(TWO_WINDOW_MCP, ['rr.hello', ...names]);
    expect(tools.map((t) => t.method)).toEqual(names.filter((n) => n !== 'rr.hello'));
    expect(names).toContain('capture');
    expect(tools.every((t) => /^[a-zA-Z0-9_-]{1,64}$/.test(t.name))).toBe(true);
  });

  it('takes schema and summary from the catalogue', () => {
    const t = buildTools(TWO_WINDOW_MCP, ['capture']).find((x) => x.method === 'capture')!;
    expect(t.inputSchema.type).toBe('object');
    expect(t.inputSchema['required']).toEqual(['target']);
    expect(t.description).toContain('capture');
  });

  it("appends the app's note to the summary", () => {
    const [t] = buildTools(TWO_WINDOW_MCP, ['commands.run']);
    expect(t!.description).toBe(
      'commands.run: Run a command by id with args; returns its result. Commands that only open a panel return no result.',
    );
  });

  it('a method the build does not know yet still becomes a pass-through tool', () => {
    const [t] = buildTools(TWO_WINDOW_MCP, ['future.thing']);
    expect(t).toMatchObject({ name: 'future_thing', method: 'future.thing' });
    expect(t!.inputSchema).toMatchObject({ type: 'object', additionalProperties: true });
    expect(t).not.toHaveProperty('annotations');
  });

  it('annotations come from the traits', () => {
    const of = (method: string) => buildTools(TWO_WINDOW_MCP, [method])[0]!.annotations;
    const hints = (readOnlyHint: boolean, destructiveHint: boolean) => ({
      readOnlyHint,
      destructiveHint,
      openWorldHint: false,
    });
    expect(of('scene.get')).toEqual(hints(true, false));
    expect(of('scene.apply')).toEqual(hints(false, false)); // the app's undo
    expect(of('vfx.apply')).toEqual(hints(false, false)); // its own undo
    expect(of('params.set')).toEqual(hints(false, true));
    const spec = { name: 'x.send', summary: '', params: {} };
    const [read] = buildTools(
      {
        ...TWO_WINDOW_MCP,
        catalogue: [{ ...spec, traits: { access: 'read', effects: ['external'] } }],
      },
      ['x.send'],
    );
    expect(read!.annotations).toEqual({ ...hints(true, false), openWorldHint: true });
  });

  it('tools/list gets everything but the method', () => {
    const [t] = buildTools(TWO_WINDOW_MCP, ['scene.get']);
    expect(Object.keys(listedTool(t!)).sort()).toEqual([
      'annotations',
      'description',
      'inputSchema',
      'name',
    ]);
  });

  it('maps tool names back to methods', () => {
    const tools = buildTools(TWO_WINDOW_MCP, ['scene.apply', 'rr.status']);
    expect(toolName('scene.apply')).toBe('scene_apply');
    expect(methodOfTool(tools, 'scene_apply')).toBe('scene.apply');
    expect(methodOfTool(tools, 'nope')).toBeNull();
  });
});

describe('formatResult', () => {
  it('plain methods: JSON text', () => {
    expect(formatResult(undefined, { a: 1 })).toEqual([
      { type: 'text', text: JSON.stringify({ a: 1 }, null, 2) },
    ]);
  });

  it('capture: image content read from the path, plus the path as text', () => {
    const out = formatResult('image', { path: '/tmp/x.png', width: 2, height: 2, seq: 1 }, (p) => {
      expect(p).toBe('/tmp/x.png');
      return Buffer.from([1, 2, 3]);
    });
    expect(out[0]).toEqual({
      type: 'image',
      data: Buffer.from([1, 2, 3]).toString('base64'),
      mimeType: 'image/png',
    });
    expect(out[1]!.type === 'text' && JSON.parse(out[1]!.text).path).toBe('/tmp/x.png');
  });

  it('capture with inline png: uses it, does not repeat it in the text', () => {
    const out = formatResult('image', { path: '/p.png', png: 'QUJD' }, () => {
      throw new Error('should not read');
    });
    expect(out[0]).toMatchObject({ type: 'image', data: 'QUJD' });
    expect(out[1]!.type === 'text' && out[1]!.text).not.toContain('QUJD');
  });

  it('capture whose file cannot be read: text only', () => {
    const out = formatResult('image', { path: '/gone.png' }, () => {
      throw new Error('ENOENT');
    });
    expect(out.map((c) => c.type)).toEqual(['text']);
  });

  const noRead = () => {
    throw new Error('should not read');
  };

  it.each(['image/jpeg', 'image/png'])('inline image: %s, the other fields as text', (mimeType) => {
    const out = formatResult('image', { image: { data: 'QUJD', mimeType }, width: 2 }, noRead);
    expect(out).toEqual([
      { type: 'image', data: 'QUJD', mimeType },
      { type: 'text', text: JSON.stringify({ width: 2 }, null, 2) },
    ]);
  });

  it('inline image wins over png and path; no base64 in the text', () => {
    const image = { data: 'QUJD', mimeType: 'image/jpeg' };
    const out = formatResult('image', { image, png: 'REVG', path: '/p.png' }, noRead);
    expect(out).toEqual([
      { type: 'image', ...image },
      { type: 'text', text: JSON.stringify({ path: '/p.png' }, null, 2) },
    ]);
  });

  it.each([
    ['null', null],
    ['a string', 'QUJD'],
    ['no data', { mimeType: 'image/jpeg' }],
    ['data not a string', { data: 7, mimeType: 'image/jpeg' }],
    ['empty data', { data: '', mimeType: 'image/jpeg' }],
    ['no mimeType', { data: 'QUJD' }],
    ['unsupported mimeType', { data: 'QUJD', mimeType: 'image/webp' }],
  ])('malformed image (%s): says so in text, no image and no base64', (_name, image) => {
    const out = formatResult('image', { image, png: 'REVG', path: '/p.png', width: 2 }, noRead);
    expect(out).toEqual([
      {
        type: 'text',
        text: 'no image: the app returned a malformed `image` (expected non-empty base64 `data` and `mimeType` image/jpeg or image/png)',
      },
      { type: 'text', text: JSON.stringify({ path: '/p.png', width: 2 }, null, 2) },
    ]);
  });
});

describe('formatError', () => {
  it('shows the code first', () => {
    expect(formatError('invalid', 'bad', { path: ['ops', 0] })).toBe(
      'error invalid: bad\n{"path":["ops",0]}',
    );
    expect(formatError('busy', 'drag', {})).toBe('error busy: drag');
  });

  it('the app may word the hint itself; without it the general line names the tool', () => {
    const data = { refusal: 'timeline-driven', hint: 'timeline.apply' };
    const last = (hint?: typeof TWO_WINDOW_MCP.refusalHint) =>
      formatError('invalid', 'not applied', data, hint).split('\n').at(-1);
    expect(last(TWO_WINDOW_MCP.refusalHint)).toBe(
      'hint: the timeline holds this field; key it with the timeline_apply tool',
    );
    expect(last()).toBe('hint: use the timeline_apply tool (timeline.apply)');
  });
});
