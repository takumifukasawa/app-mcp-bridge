import { afterEach, describe, expect, it, vi } from 'vitest';
import { API_BASE_ERROR_CODES, rpcCodeFor, toApiErrorBody } from './contract.js';
import {
  apiSeq,
  apiSeqReason,
  bumpApiRevision,
  createApiConflict,
  createApiRevisions,
} from './revisions.js';
import { afterSeqState, newSeqBase, SEQ_SPAN, seqEpoch } from './seq.js';

const BASE = 5 * SEQ_SPAN;
const at = (photo: string | null, layer: string | null = 'main') => ({ photo, layer });
const revisions = (photo: string) => createApiRevisions(['photo', 'layer'], at(photo), BASE);

describe('revisions of a subject', () => {
  it('tells an edit from another subject, the outermost key first', () => {
    const r = revisions('a');
    const seen = apiSeq(r);
    expect(seen).toBe(BASE + 1);
    expect(apiSeqReason(r, seen)).toBeNull();
    expect(bumpApiRevision(r, at('a'))).toBe(seen + 1);
    expect(apiSeq(r)).toBe(seen + 1);
    expect(apiSeqReason(r, seen)).toEqual({ reason: 'edited' });
    bumpApiRevision(r, at('a', 'web'));
    expect(apiSeqReason(r, seen)).toEqual({ reason: 'other', key: 'layer' });
    bumpApiRevision(r, at('b', 'web'));
    expect(apiSeqReason(r, seen)).toEqual({ reason: 'other', key: 'photo' });
  });

  it('a subject opened again counts as edited', () => {
    const r = revisions('a');
    const seen = apiSeq(r);
    bumpApiRevision(r, at(null, null));
    expect(apiSeqReason(r, seen)).toEqual({ reason: 'other', key: 'photo' });
    bumpApiRevision(r, at('a'));
    expect(apiSeqReason(r, seen)).toEqual({ reason: 'edited' });
  });

  it('knows the last 200 subjects, and says so of a seq from before', () => {
    const r = revisions('0');
    const first = apiSeq(r);
    const seqs = [first];
    for (let i = 1; i <= 200; i++) seqs.push(bumpApiRevision(r, at(String(i))));
    expect(apiSeqReason(r, seqs[1]!)).toEqual({ reason: 'other', key: 'photo' });
    expect(apiSeqReason(r, first)).toEqual({ reason: 'tooOld' });
    // edits take no place
    for (let i = 0; i < 500; i++) bumpApiRevision(r, at('200'));
    expect(apiSeqReason(r, seqs[1]!)).toEqual({ reason: 'other', key: 'photo' });
    expect(apiSeqReason(r, seqs[200]!)).toEqual({ reason: 'edited' });
  });

  it('a seq that was never given out, or is from another page session', () => {
    const r = revisions('a');
    bumpApiRevision(r, at('a'));
    for (const seq of [BASE, apiSeq(r) + 1, 0, -1, BASE + 1.5, NaN, Infinity, 4 * SEQ_SPAN + 1])
      expect(apiSeqReason(r, seq), String(seq)).toEqual({ reason: 'notThisRun' });
  });

  it('keeps its own copy of the subject', () => {
    const subject = { photo: 'a', layer: 'main' };
    const r = createApiRevisions(['photo', 'layer'], subject, BASE);
    const seen = apiSeq(r);
    subject.photo = 'b';
    bumpApiRevision(r, subject);
    expect(apiSeqReason(r, seen)).toEqual({ reason: 'other', key: 'photo' });
  });
});

describe('the first number', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });
  const startWith = (random: number) => {
    vi.spyOn(Math, 'random').mockReturnValue(random);
    return createApiRevisions(['doc'], { doc: 'a' });
  };

  it('two apps that start at the same time do not take the seq of each other', () => {
    vi.useFakeTimers({ now: new Date('2026-12-25T00:00:00Z') });
    const [one, two] = [startWith(0.25), startWith(0.75)];
    for (const r of [one, two]) for (let i = 0; i < 1000; i++) bumpApiRevision(r, { doc: 'a' });
    expect(apiSeq(one)).not.toBe(apiSeq(two));
    expect(apiSeqReason(two, apiSeq(one))).toEqual({ reason: 'notThisRun' });
    expect(apiSeqReason(one, apiSeq(two))).toEqual({ reason: 'notThisRun' });
  });

  it('stays in the epoch of the start, with room for half a million edits', () => {
    vi.useFakeTimers({ now: new Date('2036-01-01T00:00:00Z') });
    const base = newSeqBase();
    const [low, high] = [apiSeq(startWith(0)), apiSeq(startWith(1 - Number.EPSILON))];
    expect(low).toBe(base + 1);
    expect(high).toBe(base + SEQ_SPAN / 2);
    expect(Number.isSafeInteger(high + SEQ_SPAN / 2)).toBe(true);
    expect(seqEpoch(high + SEQ_SPAN / 2 - 1)).toBe(seqEpoch(base));
    vi.advanceTimersByTime(100); // a page loaded later, with the lowest number
    expect(afterSeqState(high, apiSeq(startWith(0)))).toBe('stale');
  });
});

describe('the conflict error', () => {
  it('is flat: reason and key beside the fields of the app, without the present seq', () => {
    const r = revisions('a');
    const seen = apiSeq(r);
    bumpApiRevision(r, at('b'));
    const why = apiSeqReason(r, seen)!;
    expect(toApiErrorBody(createApiConflict(why, 'look again', { fileName: 'b.jpg' }))).toEqual({
      code: 'conflict',
      message: 'look again',
      data: { reason: 'other', key: 'photo', fileName: 'b.jpg' },
    });
  });

  it('the fields of the app cannot replace reason or key', () => {
    const mine = { reason: 'x', key: 'x', seq: 1 };
    expect(createApiConflict({ reason: 'edited' }, 'm', mine).apiError.data).toEqual({
      reason: 'edited',
      seq: 1,
    });
    expect(createApiConflict({ reason: 'other', key: 'layer' }, 'm', mine).apiError.data).toEqual({
      reason: 'other',
      key: 'layer',
      seq: 1,
    });
    expect(mine).toEqual({ reason: 'x', key: 'x', seq: 1 });
  });

  it('is a code of the package with the default JSON-RPC number', () => {
    expect(API_BASE_ERROR_CODES).toContain('conflict');
    expect(rpcCodeFor('conflict')).toBe(-32000);
  });
});
