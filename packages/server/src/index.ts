// @ancestry-manager/server
//
// Entry point. Starts the Fastify HTTP server (localhost-only in MVP per FR65
// and NFR16) and the co-resident Anthropic MCP server. Both share the
// @ancestry-manager/core data-access library by direct import.
//
// Full Story 1.9 wires:
//   - Fastify app (plugins: error-handler, request-id, static-spa, logging)
//   - HTTP routes (one per operation)
//   - MCP server (transports/stdio.ts in native mode; streamable-http.ts in Docker)
//   - MCP tool handlers (mcp-tools/*.ts)
//   - AI-provenance validation middleware
//
// This file is intentionally minimal in v0.1 bootstrap (Story 1.2); subsequent
// stories add the substantive code.

export const SERVER_VERSION = '0.1.0' as const;

// When run directly (production or dev), boot the server. The actual server
// construction lives in app.ts (Story 1.9). This conditional avoids running
// on import (e.g., from tests).
if (import.meta.url === `file://${process.argv[1]}`) {
  console.warn(
    '@ancestry-manager/server: bootstrap-only stub. Story 1.9 wires the actual server.',
  );
}
