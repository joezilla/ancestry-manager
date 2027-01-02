import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import type { ServerContext } from './context.js';
import type { OperationRegistry } from './operations/registry.js';
import { registerAllTools } from './mcp-tools/register.js';
import { MCP_SERVER_INSTRUCTIONS } from './mcp-text-format.js';
import { buildInfo } from './build-info.js';

/** The MCP server's name (initialize result). Tool names don't depend on it. */
export const MCP_SERVER_NAME = 'otlet';

export interface BuildMcpServerOptions {
  ctx: ServerContext;
  registry: OperationRegistry;
}

/**
 * Construct the raw MCP Server (not McpServer) and register all tool handlers.
 *
 * Why the raw Server class? The high-level `McpServer.registerTool()` API
 * only accepts zod schemas for `inputSchema`. The tool surface requires that
 * `tools/list` publish plain JSON Schema 2020-12 — easy with the raw
 * `setRequestHandler(ListToolsRequestSchema, ...)` low-level API, awkward
 * with McpServer's zod-coupled wrapper. The raw API is the right tool here.
 */
export async function buildMcpServer(options: BuildMcpServerOptions): Promise<Server> {
  const { ctx, registry } = options;
  const server = new Server(
    // The name clients see in their server list; the version is the app's own.
    { name: MCP_SERVER_NAME, version: buildInfo().version },
    // `instructions` is the server's description for MCP clients (initialize result).
    { capabilities: { tools: {} }, instructions: MCP_SERVER_INSTRUCTIONS },
  );
  registerAllTools(server, ctx, registry);
  return server;
}
