/** Story 26.2 — blob-store keys (spec §1; ADR-P1 b). */

const SHA256 = /^[0-9a-f]{64}$/;
const VARIANT = /^[a-z0-9][a-z0-9.-]{0,40}$/;

export function isSha256(value: unknown): value is string {
  return typeof value === 'string' && SHA256.test(value);
}

export function assertSha256(sha256: string): void {
  if (!isSha256(sha256)) throw new TypeError(`not a lowercase hex sha256: ${JSON.stringify(sha256)}`);
}

export function assertVariant(variant: string): void {
  if (!VARIANT.test(variant) || variant.includes('..')) throw new TypeError(`invalid derived variant: ${JSON.stringify(variant)}`);
}

/** `blobs/<aa>/<bb>/<sha256>` — the source blob's key (also its path inside an export). */
export function blobKey(sha256: string): string {
  assertSha256(sha256);
  return `blobs/${sha256.slice(0, 2)}/${sha256.slice(2, 4)}/${sha256}`;
}

/** `derived/<sha256>/<variant>` — a derived file (thumbnail, page render) of a source blob. */
export function derivedKey(sha256: string, variant: string): string {
  assertSha256(sha256);
  assertVariant(variant);
  return `derived/${sha256}/${variant}`;
}

/** The SHA-256 a source-blob key names, or null when the key is not a well-formed source key. */
export function shaFromBlobKey(key: string): string | null {
  const m = /^blobs\/([0-9a-f]{2})\/([0-9a-f]{2})\/([0-9a-f]{64})$/.exec(key);
  if (!m) return null;
  const sha = m[3] ?? '';
  return sha.startsWith(`${m[1]}${m[2]}`) ? sha : null;
}
