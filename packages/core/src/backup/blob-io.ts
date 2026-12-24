/** Story 26.8 — moved to `blobs/` in Story 26.2; this internal shim re-exports them for export.ts and import.ts (the backup barrel doesn't). */
export type { BlobRef, BlobSink, BlobSource } from '../blobs/types.js';
export { hashingStream, sha256File, verifyingStream } from '../blobs/streams.js';
