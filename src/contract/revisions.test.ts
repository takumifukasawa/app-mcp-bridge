import { describe, expect, it } from 'vitest';
import { API_BASE_ERROR_CODES, rpcCodeFor, toApiErrorBody } from './contract.js';
import {
  apiSeq,
  apiSeqReason,
  bumpApiRevision,
  createApiConflict,
  createApiRevisions,
} from './revisions.js';
import { SEQ_SPAN, seqEpoch } from './seq.js';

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

  it('starts at the base of the page session', () => {
    const r = createApiRevisions(['doc'], { doc: null });
    expect(seqEpoch(apiSeq(r))).toBeGreaterThan(0);
    expect(apiSeq(r) % SEQ_SPAN).toBe(1);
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

describe('the conflict error', () => {
  it('is flat: reason, key and the present seq beside the fields of the app', () => {
    const r = revisions('a');
    const seen = apiSeq(r);
    const seq = bumpApiRevision(r, at('b'));
    const why = apiSeqReason(r, seen)!;
    expect(toApiErrorBody(createApiConflict(r, why, 'look again', { fileName: 'b.jpg' }))).toEqual({
      code: 'conflict',
      message: 'look again',
      data: { reason: 'other', key: 'photo', seq, fileName: 'b.jpg' },
    });
  });

  it('the fields of the app cannot replace reason, key or seq', () => {
    const r = revisions('a');
    const mine = { reason: 'x', key: 'x', seq: 1 };
    const seq = apiSeq(r);
    expect(createApiConflict(r, { reason: 'edited' }, 'm', mine).apiError.data).toEqual({
      reason: 'edited',
      seq,
    });
    expect(
      createApiConflict(r, { reason: 'other', key: 'layer' }, 'm', mine).apiError.data,
    ).toEqual({ reason: 'other', key: 'layer', seq });
    expect(mine).toEqual({ reason: 'x', key: 'x', seq: 1 });
  });

  it('is a code of the package with the default JSON-RPC number', () => {
    expect(API_BASE_ERROR_CODES).toContain('conflict');
    expect(rpcCodeFor('conflict')).toBe(-32000);
  });
});
