/** The MCP server: tools from the catalogue / the app's hello, calls forwarded to the app. */
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { callChooseTool, checkChooseTool, chooseTool, isChooseTool } from './choose.js';
import type { McpApp, McpConnection } from './mcp-app.js';
import { isRpcError } from './rpc-error.js';
import {
  buildTools,
  findTool,
  formatError,
  formatResult,
  listedTool,
  type ToolDef,
} from './tools.js';

/** The live app's method list; the known catalogue when no app is up (so the tools stay listed). */
async function currentTools(app: McpApp, conn: Pick<McpConnection, 'hello'>): Promise<ToolDef[]> {
  let methods: readonly { name: string }[];
  try {
    methods = (await conn.hello()).methods;
  } catch {
    methods = app.catalogue;
  }
  const tools = buildTools(
    app,
    methods.map((m) => m.name),
  );
  // a newer app may have a method of that name; the catalogue is checked at the start
  return app.chooseTool ? tools.filter((t) => !isChooseTool(t.name)) : tools;
}

/** The server without a transport (`serveMcp` connects it to stdio). */
export function createMcpServer(app: McpApp, conn: McpConnection): Server {
  if (app.chooseTool) checkChooseTool(app, conn);
  const server = new Server(
    { name: app.serverName, version: app.serverVersion },
    { capabilities: { tools: app.chooseTool ? { listChanged: true } : {} } },
  );
  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: [
      ...(await currentTools(app, conn)).map(listedTool),
      ...(app.chooseTool ? [chooseTool(app)] : []),
    ],
  }));
  server.setRequestHandler(CallToolRequestSchema, async (req, extra) => {
    if (app.chooseTool && isChooseTool(req.params.name)) {
      const { changed, code, text } = await callChooseTool(conn, req.params.arguments);
      if (changed) await server.sendToolListChanged().catch(() => {}); // the client has gone
      return {
        ...(code === undefined ? {} : { isError: true }),
        content: [
          { type: 'text' as const, text: code === undefined ? text : formatError(code, text, {}) },
        ],
      };
    }
    // before the first await: a call is meant for the app chosen when it arrived
    const line = conn.pin?.(extra.signal) ?? conn;
    const tool = findTool(await currentTools(app, line), req.params.name);
    if (tool === null)
      return {
        isError: true,
        content: [
          { type: 'text' as const, text: `error unknownMethod: no tool ${req.params.name}` },
        ],
      };
    try {
      const result = await line.call(tool.method, req.params.arguments ?? {});
      return { content: formatResult(tool.resultKind, result) };
    } catch (e) {
      const text = isRpcError(e)
        ? formatError(e.code, e.message, e.data, app.refusalHint)
        : formatError('internal', (e as Error).message, {});
      return { isError: true, content: [{ type: 'text' as const, text }] };
    }
  });
  return server;
}

/** Serve MCP over stdio until stdin closes. */
export async function serveMcp(app: McpApp, conn: McpConnection): Promise<void> {
  const transport = new StdioServerTransport();
  transport.onclose = () => conn.close();
  await createMcpServer(app, conn).connect(transport);
}
