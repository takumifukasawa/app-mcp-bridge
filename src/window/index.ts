/** `app-mcp-bridge/window`: the handlers of one window. No Node, no DOM. */
export {
  connectApiHandlerRegistry,
  createApiHandlerRegistry,
  dispatchApiCall,
  registerApiHandler,
  type ApiHandler,
  type ApiHandlerRegistry,
  type ApiWindowControl,
} from './registry.js';
