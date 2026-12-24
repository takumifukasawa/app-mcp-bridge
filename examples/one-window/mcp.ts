// mcp.ts: the MCP server, a separate process the AI client starts
import { runCli } from 'app-mcp-bridge/mcp';
import { IDENTITY, METHODS } from './api.js';

runCli({
  bin: 'foto-mcp',
  identity: IDENTITY,
  app: {
    serverName: 'foto',
    serverVersion: '1.0.0',
    displayName: IDENTITY.displayName,
    catalogue: METHODS,
    notTools: [IDENTITY.helloMethod],
  },
});
