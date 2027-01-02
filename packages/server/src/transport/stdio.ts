import type { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';

/**
 * Attach the MCP server to stdio for native run.
 *
 * Streamable HTTP transport (Docker and network mode) is transport/streamable-http.ts.
 */
export async function attachStdioTransport(server: Server): Promise<void> {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}
