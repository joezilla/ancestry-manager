/** Lives in `blobs/`; this internal shim re-exports them for export.ts and import.ts (the backup barrel doesn't). */
export type { BlobRef, BlobSink, BlobSource } from '../blobs/types.js';
export { hashingStream, sha256File, verifyingStream } from '../blobs/streams.js';
