// edits.ts, in the window: an edit is only taken for the photo and the state the client has seen
import {
  apiSeq,
  apiSeqReason,
  bumpApiRevision,
  createApiConflict,
  createApiRevisions,
} from 'app-mcp-bridge/contract';

const shown = { photo: 'a.jpg', layer: 'main' }; // stands for the app's own state
let stops = 0;

const revisions = createApiRevisions(['photo', 'layer'], shown); // from the outermost in

/** The app calls this after every change, the user's and the client's. */
export const changed = (): number => bumpApiRevision(revisions, shown);

/** The user opens another photo. */
export function openPhoto(photo: string): void {
  shown.photo = photo;
  changed();
}

/** Handler of a read: the client gets the seq to send with its next write. */
export const getExposure = () => ({ ...shown, stops, seq: apiSeq(revisions) });

/** Handler of a write. */
export function setExposure(params: { stops: number; seq: number }) {
  const why = apiSeqReason(revisions, params.seq);
  if (why) {
    const what = why.reason === 'other' ? `another ${why.key} is open` : 'the photo has changed';
    throw createApiConflict(revisions, why, `${what}; read it again before you edit`, { ...shown });
  }
  stops = params.stops; // no `await` between the check and the change
  return { stops, seq: changed() };
}
