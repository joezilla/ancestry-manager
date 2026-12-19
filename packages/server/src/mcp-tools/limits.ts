/** Story 20.4 — the largest file `upload_attachment` accepts over MCP. */
export const MCP_UPLOAD_MAX_BYTES = 25 * 1024 * 1024;

/** Request-body limit for /mcp: base64 of MCP_UPLOAD_MAX_BYTES plus JSON-RPC headroom. */
export const MCP_HTTP_BODY_LIMIT = Math.ceil((MCP_UPLOAD_MAX_BYTES * 4) / 3) + 2 * 1024 * 1024;
