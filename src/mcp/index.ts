/** `app-mcp-bridge/mcp`: the MCP server of an app, run by the AI client as its own process. */
export type { ChooseOutcome, McpApp, McpConnection, McpMethod } from './mcp-app.js';

// the whole command line over the app's local socket
export { runCli, type CliApp } from './run-cli.js';

// the server over any connection (for example HTTP); refusals are `createRpcError` errors
export { createMcpServer, serveMcp } from './server.js';
export { createRpcError, isRpcError, type RpcError } from './rpc-error.js';

// the local socket as a connection
export {
  bridgeCall,
  bridgeConnection,
  closeBridge,
  createBridge,
  isReadOnlyMethod,
  type Bridge,
  type BridgeApp,
} from './bridge.js';

// how methods and refusals read as tools (an app names tools in its notes and tests its catalogue)
export { buildTools, formatError, toolName, type ToolDef } from './tools.js';
