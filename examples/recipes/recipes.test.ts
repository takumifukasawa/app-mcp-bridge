/** The README's shorter examples: the same text as these files, and they work. */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { photo, setCrop } from './crop.js';
import { getExposure, openPhoto, setExposure } from './edits.js';
import { createAiMark } from './mark.js';

const HERE = import.meta.dirname;
const README = readFileSync(resolve(HERE, '../../README.md'), 'utf8');

it.each(['edits.ts', 'crop.ts', 'mark.ts'])('the README shows %s as it is', (f) => {
  const code = readFileSync(join(HERE, f), 'utf8');
  expect(README.includes(`\`\`\`ts\n${code}\`\`\``), `copy ${f} into README.md`).toBe(true);
});

describe('edits.ts', () => {
  it('takes an edit with the present seq and refuses one for another photo', () => {
    const { seq } = getExposure();
    const edited = setExposure({ stops: 1, seq });
    expect(getExposure()).toMatchObject({ stops: 1, seq: edited.seq });
    openPhoto('b.jpg');
    expect(() => setExposure({ stops: 2, seq: edited.seq })).toThrow('another photo is open');
    expect(getExposure()).toMatchObject({ photo: 'b.jpg', stops: 1 });
  });
});

describe('crop.ts', () => {
  const dataOf = (params: unknown): unknown => {
    try {
      return setCrop(params);
    } catch (e) {
      return (e as { apiError: { code: string; data?: object } }).apiError;
    }
  };

  it('joins the problems of the schema and its own, after its other refusals', () => {
    expect(dataOf({ width: 100 })).toEqual({ width: 100 });
    expect(dataOf(undefined)).toMatchObject({ code: 'invalid', data: { path: ['width'] } });
    expect(dataOf({ width: 5000 })).toMatchObject({
      message: 'width must be at most 4000, the photo',
      data: { path: ['width'] },
    });
    photo.dragging = true;
    expect(dataOf({ width: 'x' })).toMatchObject({ code: 'busy' });
    photo.dragging = false;
  });
});

describe('mark.ts', () => {
  afterEach(() => vi.useRealTimers());

  it('is active for a while after the last call, and off at once', () => {
    vi.useFakeTimers();
    const shown: string[] = [];
    const mark = createAiMark((m) => shown.push(m));
    mark.setListening(true);
    mark.called();
    vi.advanceTimersByTime(2000);
    mark.called();
    vi.advanceTimersByTime(2000);
    expect(shown).toEqual(['open', 'active']);
    vi.advanceTimersByTime(1000);
    expect(shown).toEqual(['open', 'active', 'open']);
    mark.called();
    mark.setListening(false);
    mark.called();
    vi.advanceTimersByTime(5000);
    expect(shown).toEqual(['open', 'active', 'open', 'active', 'off']);
  });
});
