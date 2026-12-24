/** `app-mcp-bridge/host`: the app's main process. Plain Node, no Electron and no MCP SDK. */
export type { ApiAppIdentity } from './identity.js';

// the routing table and main's handlers; works with the endpoint closed
export {
  apiMethodPolicyFromEnv,
  createApiRouter,
  helloOf,
  methodList,
  registerMainApiHandler,
  routeApiCall,
  type ApiMethodPolicy,
  type ApiRouter,
  type ApiRouterDeps,
  type MainApiHandler,
  type MethodRefusalText,
} from './router.js';

// the line to the windows
export {
  callWindowBridge,
  createWindowBridge,
  goneWindowBridge,
  readyWindowBridge,
  replyWindowBridge,
  type WindowBridge,
  type WindowBridgeDeps,
} from './window-bridge.js';
export { createNavigationTracker, type NavigationTracker } from './navigation.js';

// letting other processes in
export { apiEndpointEnabled, apiEndpointEnabledBySetting, apiMode } from './enable.js';
export {
  closeOpenedEndpoint,
  closeOpenedEndpointSync,
  openApiEndpoint,
  type ApiInstanceInfo,
  type OpenApiEndpointOptions,
  type OpenedEndpoint,
} from './open-endpoint.js';
export {
  closeEndpointSwitchSync,
  createEndpointSwitch,
  setEndpointSwitch,
  type EndpointSwitch,
  type EndpointSwitchState,
} from './endpoint-switch.js';
export { removeApiLeftovers } from './leftovers.js';
export { apiOutcome, createCallLog, withCallLog, type ApiCallLog } from './call-log.js';

// the discovery files (for an app's own tests and tools)
export {
  discoveryDir,
  discoveryFile,
  findWorktreeRoot,
  listApiInstances,
  pidAlive,
  type ApiInstance,
} from './discovery.js';
