/** `app-mcp-bridge/contract`: what an app declares. Pure: usable in main, a window and a client. */
export {
  API_BASE_ERROR_CODES,
  API_BASE_METHOD_EFFECTS,
  API_CALL_TIMEOUT_MS,
  API_MAIN_TARGET,
  createApiError,
  isApiCall,
  isApiError,
  isApiReply,
  methodTable,
  rpcCodeFor,
  toApiErrorBody,
  type ApiBaseErrorCode,
  type ApiBaseMethodEffect,
  type ApiCall,
  type ApiError,
  type ApiErrorBody,
  type ApiHello,
  type ApiImage,
  type ApiMethodSpec,
  type ApiMethodTraits,
  type ApiMethodUndo,
  type ApiReply,
  type JsonSchema,
} from './contract.js';
export { apiParamProblems, unsupportedParamKeywords, type ApiParamProblem } from './params.js';
export {
  apiSeq,
  apiSeqReason,
  bumpApiRevision,
  createApiConflict,
  createApiRevisions,
  type ApiRevisions,
  type ApiSeqReason,
  type ApiSubject,
} from './revisions.js';
export { afterSeqState, newSeqBase, SEQ_SPAN, seqEpoch } from './seq.js';
