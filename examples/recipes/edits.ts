// edits.ts, in the window: an edit is only taken for the photo and the state the client has seen
import {
  apiSeq,
  apiSeqReason,
  bumpApiRevision,
  createApiConflict,
  createApiRevisions,
  type ApiSeqReason,
} from 'app-mcp-bridge/contract';
import { registerApiHandler, type ApiHandlerRegistry } from 'app-mcp-bridge/window';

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

/** What the AI is told, by reason. */
function textOf(why: ApiSeqReason<'photo' | 'layer'>): string {
  switch (why.reason) {
    case 'other':
      return `another ${why.key} is open`;
    case 'edited':
      return 'the photo has changed since you read it';
    case 'notThisRun':
      return 'this seq is not from this run of the app';
    case 'tooOld':
      return 'this seq is too old to tell what it was about';
  }
}

/** Handler of a read: the client gets the seq to send with its next write. */
export const getExposure = () => ({ ...shown, stops, seq: apiSeq(revisions) });

/** Handler of a write. */
export function setExposure(params: { stops: number; seq: number }) {
  const why = apiSeqReason(revisions, params.seq);
  if (why)
    throw createApiConflict(why, `${textOf(why)}; read it again before you edit`, { ...shown });
  stops = params.stops; // no `await` between the check and the change
  return { stops, seq: changed() };
}

export function registerEdits(registry: ApiHandlerRegistry): void {
  registerApiHandler(registry, 'exposure.get', getExposure);
  // the cast holds because the router has `checkParams: true`: other params never get here
  registerApiHandler(registry, 'exposure.set', (params) =>
    setExposure(params as { stops: number; seq: number }),
  );
}
