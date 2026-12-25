/**
 * The precondition of a write: a client sends the `seq` it last saw, and the app refuses with
 * `conflict` when its subject (the open document, the chosen page) or its content has changed since.
 * Which subject each seq belongs to is kept, so that the refusal can name the right reason.
 */
import { createApiError, type ApiError } from './contract.js';
import { newSeqBase } from './seq.js';

/** What the numbers are about, by the keys given, such as `{ photo: path, layer: id }`. */
export type ApiSubject<Key extends string> = Readonly<Record<Key, string | null>>;

/**
 * Why a seq is not the present one.
 * - `other`: it was about another subject; `key` is the outermost key that differs.
 * - `edited`: the same subject, changed or opened again.
 * - `notThisRun`: from before the page was loaded, or never given out.
 * - `tooOld`: which subject it was about is no longer known.
 */
export type ApiSeqReason<Key extends string> =
  | { readonly reason: 'other'; readonly key: Key }
  | { readonly reason: 'edited' | 'notThisRun' | 'tooOld' };

/** How many of the last subjects are remembered. Edits take no place. */
const HISTORY_LIMIT = 200;

type Shown = { readonly from: number; readonly ids: readonly (string | null)[] };

/** Made by `createApiRevisions`; read and changed only through the functions of this file. */
export type ApiRevisions<Key extends string> = {
  readonly keys: readonly Key[];
  readonly first: number;
  seq: number;
  /** The last subjects, each from which seq on; the last one is the present one. */
  readonly history: Shown[];
};

/** `keys`: from the outermost in. `base`: only for tests. */
export function createApiRevisions<Key extends string>(
  keys: readonly Key[],
  subject: ApiSubject<NoInfer<Key>>,
  base: number = newSeqBase(),
): ApiRevisions<Key> {
  const first = base + 1;
  const order = [...keys];
  return {
    keys: order,
    first,
    seq: first,
    history: [{ from: first, ids: order.map((k) => subject[k]) }],
  };
}

/** The present seq. */
export function apiSeq<Key extends string>(r: ApiRevisions<Key>): number {
  return r.seq;
}

/** The content or the subject has changed; `subject` is the present one. Returns the new seq. */
export function bumpApiRevision<Key extends string>(
  r: ApiRevisions<Key>,
  subject: ApiSubject<NoInfer<Key>>,
): number {
  r.seq++;
  const ids = r.keys.map((k) => subject[k]);
  const now = r.history.at(-1)!.ids;
  if (ids.some((id, i) => id !== now[i])) {
    r.history.push({ from: r.seq, ids });
    if (r.history.length > HISTORY_LIMIT) r.history.shift();
  }
  return r.seq;
}

/** Why `seq` is not the present one; null when it is. */
export function apiSeqReason<Key extends string>(
  r: ApiRevisions<Key>,
  seq: number,
): ApiSeqReason<Key> | null {
  if (seq === r.seq) return null;
  if (!Number.isSafeInteger(seq) || seq > r.seq || seq < r.first) return { reason: 'notThisRun' };
  let at = r.history.length - 1;
  while (at >= 0 && r.history[at]!.from > seq) at--;
  if (at < 0) return { reason: 'tooOld' };
  const seen = r.history[at]!;
  const now = r.history.at(-1)!.ids;
  const key = r.keys.find((_, i) => seen.ids[i] !== now[i]);
  return key === undefined ? { reason: 'edited' } : { reason: 'other', key };
}

/**
 * The refusal of a write. Its `data` holds `reason`, `key` (only for `other`) and the present `seq`;
 * `data` adds the app's own fields, which cannot replace these three.
 */
export function createApiConflict<Key extends string>(
  r: ApiRevisions<Key>,
  why: ApiSeqReason<NoInfer<Key>>,
  message: string,
  data?: Readonly<Record<string, unknown>>,
): ApiError<'conflict'> {
  const all: Record<string, unknown> = { ...data, reason: why.reason, seq: r.seq };
  // an app's `key` beside another reason would read as the key of that reason
  delete all['key'];
  if (why.reason === 'other') all['key'] = why.key;
  return createApiError('conflict', message, all);
}
