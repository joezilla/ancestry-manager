/** Story 26.8 — moved to `blobs/` in Story 26.2; re-exported here for the backup module. */
export type { BlobRef, BlobSink, BlobSource } from '../blobs/types.js';
export { hashingStream, sha256File, verifyingStream } from '../blobs/streams.js';
