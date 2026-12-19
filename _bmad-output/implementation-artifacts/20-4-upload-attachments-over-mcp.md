# Story 20.4: Upload Attachments over MCP

Status: review

## Story

**As** an AI peer on a remote MCP connection, **I want** to upload a file through MCP, **so that** I don't need the multipart HTTP side channel. From connector feedback 2026-12-19 ("An upload tool inside the MCP").

## Tasks / Subtasks

- [x] Extracted the upload pipeline from `POST /api/upload_attachment` into `storeUploadedFile(ctx, input)` (sniffing, declared-vs-detected check, per-kind allowlist and caps, atomic link-finalize, SHA-256, EXIF); the route is a thin multipart wrapper over it
- [x] `upload_attachment` MCP tool (`mcp-tools/upload-attachment-tool.ts`): filename + content_base64 (+ optional mime, _batch_id); 25 MB cap checked from the encoded length before decoding; rejects bad base64 and `data:` URLs; no mime → sniffed type stands, text types from the extension (`declaredIsGuess`); not staged, like the HTTP route
- [x] **Bug fix:** `/mcp` used Fastify's default 1 MiB body limit, so even before this story large tool calls failed; now `MCP_HTTP_BODY_LIMIT` (~35 MB)
- [x] `/mcp` enable/token/Host/method checks moved to `onRequest`, so a large body from a caller without the token is refused before it is read
- [x] Server instructions + docs/operating/mcp-over-http.md: upload → create_attachment → attach_to_entity, approvals, retries
- [x] Tests: connector-feedback (+5: upload→create→approve, mime match/mismatch, misnamed png, text by extension, bad input/oversize); streamable-http (+1: 2 MB through HTTP, verified failing without the limit; 401 without token); integration tool count 30

## Dev Notes

- `_request_id` on upload_attachment is accepted but a retry stores a second copy of the bytes (harmless orphan until a cleanup tool exists); the staged create_attachment that follows is idempotent.

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5)

### File List

- packages/server/src/routes/upload-attachment.ts
- packages/server/src/mcp-tools/upload-attachment-tool.ts (new), limits.ts (new), register.ts
- packages/server/src/transport/streamable-http.ts, streamable-http.test.ts
- packages/server/src/mcp-text-format.ts, mcp-tools/connector-feedback.test.ts, server.integration.test.ts
- docs/operating/mcp-over-http.md
