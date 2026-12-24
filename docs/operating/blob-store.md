# Blob store (binaries outside git)

From v1.5, binaries (scans, photos, PDFs) live in a content-hash blob store instead of git (ADR-P1, `docs/design/blob-storage-spec.md`). Story 26.2 adds the store itself. **The app does not use it yet:**
- uploads and readers switch in 26.4;
- serving switches in 26.5;
- the cache and offline outbox come in 26.3;
- the existing archive is moved in 26.7.

## Drivers

| Driver | Where blobs live | When to use it |
|---|---|---|
| `s3` | an S3-compatible bucket you own, **Cloudflare R2 by default** | the chosen setup: R2 holds the master copy (with a local cache from 26.3) |
| `local` | a folder on this machine, **outside the data repo** | self-hosting without a cloud account, or fully offline use |

Blobs are stored once per content (keyed by SHA-256), never changed, and only become visible after every byte has been verified.

## Settings

Set environment variables, or put a `[blob_store]` table in `.ancestry-manager.toml`. The environment wins. **Never put credentials in the data repo.**

| Environment variable | `[blob_store]` key | Meaning |
|---|---|---|
| `ANCESTRY_BLOB_DRIVER` | `driver` | `s3` or `local`; unset = no blob store |
| `ANCESTRY_BLOB_DIR` | `dir` | local driver: the folder, as an **absolute path** (`~` is not expanded), outside the data repo |
| `ANCESTRY_S3_ENDPOINT` | `s3_endpoint` | R2: `https://<account id>.r2.cloudflarestorage.com` (no path; the bucket goes in the next setting) |
| `ANCESTRY_S3_BUCKET` | `s3_bucket` | bucket name |
| `ANCESTRY_S3_REGION` | `s3_region` | `auto` for R2 (default) |
| `ANCESTRY_S3_ACCESS_KEY_ID` | `s3_access_key_id` | from the R2 API token |
| `ANCESTRY_S3_SECRET_ACCESS_KEY` | `s3_secret_access_key` | from the R2 API token (secret) |
| `ANCESTRY_SIGNED_URL_SECONDS` | `signed_url_seconds` | download-link lifetime, default 900 (15 minutes), at most 604800 |
| `ANCESTRY_BLOB_CACHE_DIR` | `cache_dir` | local cache folder (used from 26.3) |
| `ANCESTRY_BLOB_CACHE_MAX_BYTES` | `cache_max_bytes` | cache cap, default 10 GiB (used from 26.3) |

## Setting up Cloudflare R2

1. In the Cloudflare dashboard, go to **R2**, then **Create bucket**. Pick a name (for example `family-archive`) and keep it **private**: no public access and no custom domain.
2. Under **R2**, choose **Manage API tokens**, then **Create API token**:
   - permission: **Object Read & Write**;
   - **apply to this bucket only**.
   
   Copy the access key ID and the secret access key. The secret is shown once.
3. In the bucket's **Settings**, under **Object lifecycle rules**, check that a rule aborts **incomplete multipart uploads** (R2 adds one for 7 days by default; keep it, or add it). Large uploads that are interrupted are then cleaned up instead of being billed forever.
4. Note your account ID; the endpoint is `https://<account id>.r2.cloudflarestorage.com`.
5. Set the variables, for example in your shell profile:
   ```sh
   export ANCESTRY_BLOB_DRIVER=s3
   export ANCESTRY_S3_ENDPOINT=https://<account id>.r2.cloudflarestorage.com
   export ANCESTRY_S3_BUCKET=family-archive
   export ANCESTRY_S3_ACCESS_KEY_ID=…
   export ANCESTRY_S3_SECRET_ACCESS_KEY=…
   ```
6. Check the setup:
   ```sh
   pnpm --filter @ancestry-manager/scripts blobs:smoke
   ```
   It writes one random 4 KiB file, reads it back whole and in part, opens it through a signed link, and deletes it. It prints `"ok": true` when everything works.

For off-site backups (Story 28.5), create a second, **read-only** token.

**Cost:** today's archive (about 3.6 GB) fits R2's free tier (10 GB-month of storage, 1M write and 10M read operations a month, no egress fees). Above that, storage costs $0.015 per GB-month.

## Developer tests (MinIO)

The S3 driver is tested against a real MinIO server, never a mock:

```sh
ANCESTRY_TEST_MINIO=1 pnpm vitest --run packages/core/src/blobs   # needs Docker running
```

- The test starts a throwaway MinIO container. MinIO stopped publishing its free Docker images in October 2025, so the tests use Chainguard's free MinIO build (`cgr.dev/chainguard/minio:latest`). Set `ANCESTRY_TEST_MINIO_IMAGE` to use another image.
- To use a MinIO you already run, set `ANCESTRY_TEST_MINIO_ENDPOINT` (plus `ANCESTRY_TEST_MINIO_USER` / `ANCESTRY_TEST_MINIO_PASSWORD`).
- Without either setting, the S3 tests are reported as **skipped**.
