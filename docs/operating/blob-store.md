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

Set environment variables, or put a `[blob_store]` table in `.otlet.toml`. The environment wins. **Never put credentials in the data repo.**

| Environment variable | `[blob_store]` key | Meaning |
|---|---|---|
| `OTLET_BLOB_DRIVER` | `driver` | `s3` or `local`; unset = no blob store |
| `OTLET_BLOB_DIR` | `dir` | local driver: the folder, as an **absolute path** (`~` is not expanded), outside the data repo |
| `OTLET_S3_ENDPOINT` | `s3_endpoint` | R2: `https://<account id>.r2.cloudflarestorage.com` (no path; the bucket goes in the next setting) |
| `OTLET_S3_BUCKET` | `s3_bucket` | bucket name |
| `OTLET_S3_REGION` | `s3_region` | `auto` for R2 (default) |
| `OTLET_S3_ACCESS_KEY_ID` | `s3_access_key_id` | from the R2 API token |
| `OTLET_S3_SECRET_ACCESS_KEY` | `s3_secret_access_key` | from the R2 API token (secret) |
| `OTLET_SIGNED_URL_SECONDS` | `signed_url_seconds` | download-link lifetime, default 900 (15 minutes), at most 604800 |
| `OTLET_SIGNED_URL_MEDIA_SECONDS` | `signed_url_media_seconds` | link lifetime for audio, video and PDF, default 21600 (6 hours), at most 604800: players keep using the link while you seek or page |
| `OTLET_BLOB_REDIRECT` | `redirect` | `on` (default): R2 files are served by a redirect to a signed link; `off`: streamed through the server (see Serving files) |
| `OTLET_BLOB_CACHE_DIR` | `cache_dir` | local cache folder (used from 26.3) |
| `OTLET_BLOB_CACHE_MAX_BYTES` | `cache_max_bytes` | cache cap, default 10 GiB (used from 26.3) |
| `OTLET_BLOB_UPLOAD_CONCURRENCY` | `upload_concurrency` | R2 only: files sent to R2 at once, 1 to 16, default 2. Lower it (1) on a slow uplink you also browse over; raise it (4) on a fast line |
| `OTLET_BLOB_OUTBOX_MIN_FREE_BYTES` | `outbox_min_free_bytes` | R2 only: new uploads are refused (HTTP 507) while the state volume would keep less free space than this, default 2147483648 (2 GiB); 0 turns the check off |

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
   export OTLET_BLOB_DRIVER=s3
   export OTLET_S3_ENDPOINT=https://<account id>.r2.cloudflarestorage.com
   export OTLET_S3_BUCKET=family-archive
   export OTLET_S3_ACCESS_KEY_ID=…
   export OTLET_S3_SECRET_ACCESS_KEY=…
   ```
6. Check the setup:
   ```sh
   pnpm --filter @otlet/scripts blobs:smoke
   ```
   It writes one random 4 KiB file, reads it back whole and in part, opens it through a signed link, and deletes it. It prints `"ok": true` when everything works.

For off-site backups (Story 28.5), create a second, **read-only** token.

**Cost:** today's archive (about 3.6 GB) fits R2's free tier (10 GB-month of storage, 1M write and 10M read operations a month, no egress fees). Above that, storage costs $0.015 per GB-month.

## Cache and offline uploads (R2 setups)

With the `s3` driver the app keeps a **local cache** and an **upload queue** (the "outbox"); the `local` driver needs neither.

- **Cache:** files read from R2 are kept in `cache_dir` (default `<data repo>/.otlet-state/blob-cache/`), checked against their SHA-256 before they're kept. When it passes `cache_max_bytes` (default 10 GiB), the least recently used files are removed until it is at 90 %. Cached files keep opening while offline.
- **Upload queue:** every new file is saved and checked in `<data repo>/.otlet-state/blob-outbox/` first, and the upload (web or MCP `upload_attachment`) answers right then: the file is usable at once (it opens, gets its thumbnail and can be attached) while it is sent to R2 in the background, `upload_concurrency` files at a time, oldest first. The MCP answer says `blob_state: "queued"` until R2 has it. Queued files are never removed by the cache cleanup, and their thumbnails are drawn and kept locally until the file itself is in R2 (and then sent too; a thumbnail whose upload fails is retried, also after a restart, and kept locally until R2 has it). Files another process put in the queue (a script sharing the state folder, or the store replaced when you save Settings) are picked up within a minute.
- **Retries:** a file whose upload fails (a timeout, a 5xx, a dropped connection) waits on its own (1 s, doubling, up to every 5 minutes) while the others keep going. Only when R2 itself can't be reached does the whole queue pause and the app count as offline. Retry counts survive a restart. Answers that clear up on their own count as retries, never as refusals: an S3 `RequestTimeout` (HTTP 400, a stalled upload on a slow line), a clock that is off (`RequestTimeTooSkewed`), an expired token, throttling.
- **The header chip** (on phones just the count; tap it for the words):
  - **"Sending N files to storage"** (neutral): normal during an import; the files are already safe on the server.
  - **"N files waiting: storage unreachable"** (amber): R2 can't be reached (or the queue is paused for a moment); the files stay on the server and go up when it is back.
  - **"N files waiting to retry"** (amber): R2 answers, but every waiting file just failed and is waiting for its next try.
  - **"N uploads stuck"** (red): R2 keeps refusing some files, or a file's bytes no longer match (see below). The tooltip gives the reason; **Storage maintenance** lists the stuck files by name.
  `GET /api/health` shows the same (`blob_store.outbox`: `pending`, `in_flight`, `stuck`, `retrying`, `failed`, `sent_last_10_min`, `free_bytes`, …) and `GET /api/blob_queue` lists each queued file with its state, attempts and last error.
- **Stuck uploads:** a file R2 refuses for good twice in a row (HTTP 400, 403 or 413: a wrong or read-only token, a bucket policy, a size limit), or that failed 10 times in a row, is "stuck". It is never dropped: it stays queued, is served from this server and is retried about every 5 minutes, after the other files. Fix the cause (the R2 token's permissions, the bucket, the file size limit) and it goes up by itself within those 5 minutes; a restart does not make it sooner. A file that reached R2 but can't be moved into the cache (the cache volume is full, or has the wrong permissions) is dropped from the queue (R2 has it); if even that fails it is retried and becomes stuck with that reason.
- **"Failed" files** are queued files whose bytes no longer match their checksum (for example, disk damage). They are set aside in `blob-outbox/failed/<sha256>` with a `.reason.txt` and never uploaded or deleted automatically; they count in the red chip. Re-adding the original document uploads a good copy and clears the entry.
- **Disk full:** when the state volume would keep less than `outbox_min_free_bytes` (default 2 GiB) free, or a write fails because the disk is full, uploads answer **507** "This server's disk is full; nothing was stored." Nothing half-written is left. Adding a file this server already holds needs no new space and is not refused. Some network and FUSE filesystems (Unraid user shares, some SMB, NFS and virtiofs mounts) can't tell their free space; then the check is skipped (health shows no `free_bytes`) and only a write that really runs out of space is refused. Free space on the state volume, or wait for the queue to drain (queued files move into the cache, which is trimmed to its cap). Health shows the free space (`free_bytes`).
- **Shutdown** saves your tree changes first, then gives uploads in progress a few seconds and aborts the rest; anything unfinished stays queued and continues on the next start.
- **Backups:** `backup:export --with-blobs` includes files still waiting in the upload queue (read only; it never drains, deletes, renames or records anything). It needs R2 to list every file, so it refuses while R2 is unreachable instead of writing an incomplete backup. It also refuses when it can't read the upload queue folder: run it where the server runs, with the same `OTLET_STATE_DIR` and as a user that can read the state folder. For a setup whose server never ran (no queue folder at all), add `--allow-missing-queue`.
- If you set `cache_dir`, it must not overlap the upload queue folder and must not be inside the data repo (outside its state folder); the server refuses to start otherwise.
- Both folders are inside the state folder, which git ignores. Don't delete `blob-outbox/` while it holds files: those files exist only on this machine until they're uploaded.

## Uploads with a store configured (from Story 26.4)

- New uploads of every kind except text go to the blob store; nothing is written under `attachments/`. Text files (`.txt`, `.md`, `.srt`) stay in git.
- Their records say `storage: blob` (schema version 2) and have no `local_path`; `GET /api/serve_attachment/<AT-id>` serves them.
- Without a store configured, nothing changes: uploads are saved under `attachments/` exactly as before.
- The web app opens every attachment record by its id (`/api/serve_attachment/<id>`), so files in the store show everywhere: galleries, sources, the media viewer, albums and photos, the tree and the person header. Older files that are not records (a Source's `image_local_path`, a filename profile photo, an old artifact image) still open by path until the migration (Story 26.7).
- Every upload dialog works with a store. The inbox stages three changes for each file (the attachment, a Source and the link between them); approve or reject them together from the inbox card.
- A stored image becomes a profile photo by its role in the person's gallery. A person has one profile photo: choosing a new one demotes the previous portrait entry and clears an older filename profile photo (that file stays in git until the migration).
- While a file waits in the upload queue (R2 offline), its tile or row shows a small "waiting to upload" badge.

## Audit and clean-up

- `pnpm --filter @otlet/scripts blobs:audit --repo <data repo> [--verify] [--json]` changes nothing. It lists:
  - **missing blobs**: records whose file isn't in the store (exit code 2);
  - **unreferenced blobs**: stored files no record, open proposal or queued upload uses (for example an upload whose record was never saved);
  - **size mismatches** (exit code 2);
  - **shared blobs**: one file used by several records (stored once);
  - with `--verify`, **damaged blobs** whose bytes no longer match (reads every file; slow).
  - **invalid records**: blob records without a usable sha256 or size (exit code 2).
- `pnpm --filter @otlet/scripts blobs:gc --repo <data repo>` lists unreferenced files older than 7 days (`--grace-days N` to change). It deletes nothing. A file a record used, or that was uploaded, within those 7 days is kept, however old the file is (so undoing a recent delete still finds its file).
- To delete them: stop the app server, then run it again with `--delete --yes`. The command holds the server's lock while it runs, so the server can't start meanwhile. Each file is checked again just before deletion; anything that gained a reference, or is too young, is skipped. The clean-up commits a report under `reports/maintenance/`; if a delete fails it stops there and still commits a report of what it deleted.
- **One store, several clones:** the clean-up only knows this clone's records, open proposals and queued uploads. If other clones or machines use the same bucket, run it only where everything is pulled and pushed: it refuses when this clone is ahead of or behind its upstream, and other clones must have pushed their proposals first. With no upstream it assumes this is the only clone.
- AI agents can run the audit (`audit_blobs`, `find_unreferenced_attachments`) but can't delete anything, and can't run `--verify` (it reads every file).
- Files kept in git (text files, and everything uploaded before a store was configured) are never touched by the clean-up.

## Serving files (from Story 26.5)

- **R2 files are not sent through the server.** After loading the record (and, from Epic 27, checking that you may read it), the server answers with a redirect to a signed R2 link. The browser then reads the file straight from R2, including partial reads for video seeking and PDF pages.
  - Links last 15 minutes (`OTLET_SIGNED_URL_SECONDS`). Audio, video and PDF links last 6 hours (`OTLET_SIGNED_URL_MEDIA_SECONDS`), because the player keeps using the same link while you seek through a long recording.
  - A signed link works for anyone holding it until it expires, so it is never logged.
- **While R2 is unreachable**, files the server has a local copy of (in the cache or still waiting to upload) are streamed from that copy instead of redirecting. Thumbnails are drawn from the local file.
- **Turning the redirect off:** `OTLET_BLOB_REDIRECT=off` (or `redirect = "off"` under `[blob_store]`) streams every file through the server instead. Use it if you can't add the CORS rule below. Files still waiting to upload, and files the server can't sign a link for while R2 is unreachable, are always streamed from the local copy.
- **Everything else is streamed with partial reads:** git files, the local store and local copies all answer `Range` requests (206, or 416 for a range past the end). Video and audio can seek and pdf.js loads page by page.
- **Damage checks:** a whole-file download of a stored file is checked against its hash as it is sent; a damaged copy ends the transfer instead of arriving looking complete. Partial reads can't be checked this way, so run `blobs:audit --verify` to find damaged copies.
- **Without a store**, responses change only by adding `Accept-Ranges` and an exact `Content-Length`, and by a filename header that also carries non-English characters (`filename*=UTF-8''…`).
- **Safe types only:** a file is shown in the browser only when its type is on the allow-list for its kind. HTML, SVG, XML and unknown types are offered as downloads.

### Moving the existing archive (one-time)

The one-time move of the existing binaries into the store, the new folder layout and the history rewrite are a runbook of their own: [migration-26-7.md](migration-26-7.md).

### R2 CORS (needed for the redirect)

Images, video and audio follow the redirect without CORS. The PDF viewer (pdf.js) reads with `fetch`, so the bucket must allow the app's origins. In the Cloudflare dashboard: R2, your bucket, Settings, CORS policy:

```json
[
  {
    "AllowedOrigins": ["http://localhost:3000", "http://localhost:5173"],
    "AllowedMethods": ["GET", "HEAD"],
    "AllowedHeaders": ["Range"],
    "ExposeHeaders": ["Accept-Ranges", "Content-Range", "Content-Length"],
    "MaxAgeSeconds": 3600
  }
]
```

- Add the address you open the app at (a hosted address later).
- `pnpm --filter @otlet/scripts blobs:smoke` reports whether the rule works (`cors_for_pdf_viewer`). Use `OTLET_SMOKE_ORIGIN` to check another origin.
- Without the rule, PDFs fail to open while the redirect is on. Everything else still works.

### Thumbnails

- PDFs (page 1) and images get 320 px thumbnails, which gallery, album and photo tiles use. The viewers still load the full file.
- With a blob store, a thumbnail is a derived file in the store (`derived/<sha256>/…`), drawn once per file content and shared by records that use the same file, including files kept in git. The old `.otlet-state/thumbs/` folder is no longer used and is removed at startup.
- Without a store, thumbnails are saved in `.otlet-state/thumbs/` as before.
- Image formats the server can't draw (HEIC, some TIFFs, SVG) have no thumbnail. Their tiles load the full image. Images larger than 50 megapixels aren't drawn, and at most two thumbnails are drawn at a time.
- A file kept in git gets a thumbnail in the store only if its bytes match the record's sha256. Otherwise the thumbnail is shown but not saved.

## Maintenance screen

- **Storage maintenance** (user menu → Data) shows the same audit as `blobs:audit` (without `--verify`) and the unused files, split into "can be deleted", "too recent" and "unknown age".
- **Delete N unused files…** lists the files and their total size; tick the checkbox to enable Delete. Each file is checked again just before deletion, and a report is committed to `reports/maintenance/`.
- It works while the server runs. The delete first waits (at most 30 seconds) for uploads in progress, then holds the data repo's write lock and pauses uploads to the store until it is done.
- Files used anywhere in git's kept history count as used: at the tip of any branch, snapshot or `discarded/…`/`merged/…` tag, and by records in an open branch's folder (Story 29.10), so branches don't block a clean-up. Before deleting, the clean-up also reads every branch and tag on GitHub (another copy's branches, or one deleted here but kept there); if one can't be read, nothing is deleted.
- As with the command, it refuses unless this copy is level with its upstream: push your local commits first (edits, approvals and earlier clean-up reports count) and pull what others pushed. A copy with remotes but no upstream (a detached HEAD, a branch that tracks nothing) is refused too; a copy with no remotes at all is treated as the only copy. The dialog says which of these applies before you delete.
- Only from this machine: the routes behind it refuse other clients, other host names, requests sent from other web pages, and anything forwarded by a proxy on this machine (Tailscale serve, cloudflared, Caddy), and AI agents have no tool for them. A hosted setup will need sign-in for this (Epics 27/28).
- Without a store the page only says that files are kept in git.

## Developer tests (MinIO)

The S3 driver is tested against a real MinIO server, never a mock:

```sh
OTLET_TEST_MINIO=1 pnpm vitest --run packages/core/src/blobs   # needs Docker running
```

- The test starts a throwaway MinIO container. MinIO stopped publishing its free Docker images in October 2025, so the tests use Chainguard's free MinIO build (`cgr.dev/chainguard/minio:latest`). Set `OTLET_TEST_MINIO_IMAGE` to use another image.
- To use a MinIO you already run, set `OTLET_TEST_MINIO_ENDPOINT` (plus `OTLET_TEST_MINIO_USER` / `OTLET_TEST_MINIO_PASSWORD`).
- Without either setting, the S3 tests are reported as **skipped**.
