/** The README's shorter examples: the same text as these files, and they work. */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { getExposure, openPhoto, setExposure } from './edits.js';

const HERE = import.meta.dirname;
const README = readFileSync(resolve(HERE, '../../README.md'), 'utf8');

it.each(['edits.ts'])('the README shows %s as it is', (f) => {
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
