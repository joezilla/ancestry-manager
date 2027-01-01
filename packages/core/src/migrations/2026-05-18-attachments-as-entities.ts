/**
 * Migration 2026-05-18: attachments as first-class entities + Artifact `A-` → `AR-` rename.
 *
 * Story 13.2. The first migration in the project's history; establishes the
 * forward-only, idempotent, single-commit convention every future migration
 * follows.
 *
 * Six phases:
 *   1. Create per-format attachment subdirectories (`attachments/{doc,audio,video,text,gedcom,bin}/`).
 *   2. Rename every `artifacts/A-<ULID>.md` → `artifacts/AR-<ULID>.md`, bump `schema_version` to 2.
 *   3. Rewrite `[[artifact:A-<ULID>]]` citations to `[[artifact:AR-<ULID>]]` in every entity body.
 *   4. For each entity with a legacy attachment field (Source `image_local_path`,
 *      Artifact `attachment_id`, Person `portrait_attachment_id`), create a new
 *      `attachment-records/AT-<ULID>.md` Attachment entity (deduped by SHA-256)
 *      and append a reference to the parent's `attachments[]` array. Legacy
 *      fields stay populated — Story 13.2 does NOT clear them.
 *   5. Emit a fidelity report at `reports/migrations/<id>.md`.
 *   6. Single atomic git commit with structured reasoning.
 *
 * Idempotent: running this twice on the same repo is a no-op. Detection via
 * (a) AR- prefix already present on Artifact files, (b) `schema_version >= 2`
 * on parent entities, (c) Attachment entities already present in
 * `attachment-records/` matched by SHA-256.
 */

import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { repoLayout } from '../canonical-store/layout.js';
import path from 'node:path';

import { ATTACHMENT_KINDS, type AttachmentKind, KIND_RULES } from '../attachments/rules.js';
import { gitCommit, type CommitMeta } from '../git/commit.js';
import { git } from '../git/exec.js';
import { newAttachmentId, newRequestId } from '../ids/index.js';
import { parseFrontmatter, serializeFrontmatter } from '../canonical-store/parse-frontmatter.js';
import type { AttachmentRole } from '../types/attachment.js';
import type {
  Migration,
  MigrationOptions,
  MigrationReport,
  MigrationSkip,
  MutableMigrationCounts,
} from './types.js';

const MIGRATION_ID = '2026-05-18-attachments-as-entities';

/** Map a file extension (lowercase, leading dot) back to its canonical AttachmentKind. */
function kindForExt(ext: string): AttachmentKind | null {
  const normalized = ext.toLowerCase();
  for (const kind of Object.keys(KIND_RULES) as AttachmentKind[]) {
    if (KIND_RULES[kind].exts.includes(normalized)) return kind;
  }
  return null;
}

/** First MIME in the allowlist for the given kind (used when migrating legacy fields that don't carry a MIME). */
function defaultMimeForKind(kind: AttachmentKind): string {
  const mimes = KIND_RULES[kind].mimes;
  return mimes[0] ?? 'application/octet-stream';
}

/** Compute SHA-256 of a file's full content (hex). */
async function sha256OfFile(filePath: string): Promise<string> {
  const hash = createHash('sha256');
  hash.update(await readFile(filePath));
  return hash.digest('hex');
}

/** Walk a directory and return absolute paths of every `.md` file. */
async function listMarkdownFiles(dir: string): Promise<string[]> {
  let entries: import('node:fs').Dirent[];
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw err;
  }
  const out: string[] = [];
  for (const entry of entries) {
    if (entry.isFile() && entry.name.endsWith('.md')) {
      out.push(path.join(dir, entry.name));
    }
  }
  return out;
}

/** The list of entity dirs that contribute to pre/post entity counts. */
const ENTITY_DIRS = ['people', 'sources', 'artifacts', 'places', 'events'] as const;

/** Count every `.md` file across the canonical entity directories. */
async function countEntityFiles(dataRepoRoot: string): Promise<number> {
  let total = 0;
  for (const dir of ENTITY_DIRS) {
    const files = await listMarkdownFiles(path.join(dataRepoRoot, dir));
    total += files.length;
  }
  return total;
}

/** Build an empty mutable counts object. */
function emptyCounts(): MutableMigrationCounts {
  const byKind = {} as Record<AttachmentKind, number>;
  for (const kind of ATTACHMENT_KINDS) byKind[kind] = 0;
  return {
    artifacts_renamed: 0,
    attachments_created: 0,
    attachments_deduped: 0,
    sources_migrated: 0,
    artifacts_migrated: 0,
    persons_migrated: 0,
    citations_rewritten: 0,
    subdirs_created: 0,
    attachments_created_by_kind: byKind,
    pre_entity_count: 0,
    post_entity_count: 0,
  };
}

/** Citation pattern: `[[artifact:A-<ULID>]]`. Captures the ULID body in group 1. */
const ARTIFACT_CITATION_OLD = /\[\[artifact:A-([0-9A-HJKMNP-TV-Z]{26})\]\]/g;

/** Index of existing Attachment entities by SHA-256, for dedup. */
type AttachmentBySha = Map<string, string /* attachment_id */>;

async function loadExistingAttachmentsBySha(
  dataRepoRoot: string,
  skipped: MigrationSkip[],
): Promise<AttachmentBySha> {
  const dir = path.join(dataRepoRoot, 'attachment-records');
  const files = await listMarkdownFiles(dir);
  const out: AttachmentBySha = new Map();
  for (const file of files) {
    try {
      const raw = await readFile(file, 'utf8');
      const { frontmatter } = parseFrontmatter(raw);
      const sha = frontmatter['sha256'];
      const id = frontmatter['id'];
      if (typeof sha === 'string' && typeof id === 'string') {
        out.set(sha, id);
      }
    } catch (err) {
      // Surface the failure in the fidelity report rather than silently swallowing.
      // The index rebuild post-migration will also flag it, but the migration's own
      // report should make the skip visible at the point it happened.
      skipped.push({
        entity_path: path.relative(dataRepoRoot, file),
        reason: `Could not parse existing Attachment record for dedup index: ${(err as Error).message}`,
      });
    }
  }
  return out;
}

/** Phase 1: ensure per-format attachment subdirectories exist. */
async function ensureSubdirs(
  dataRepoRoot: string,
  dryRun: boolean,
  counts: MutableMigrationCounts,
): Promise<void> {
  const subdirs = ['doc', 'audio', 'video', 'text', 'gedcom', 'bin'];
  for (const subdir of subdirs) {
    const fullPath = path.join(dataRepoRoot, 'attachments', subdir);
    try {
      await stat(fullPath);
      // Already exists — no-op.
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        if (!dryRun) await mkdir(fullPath, { recursive: true });
        counts.subdirs_created += 1;
      } else {
        throw err;
      }
    }
  }
}

/**
 * Phase 2: rename Artifact files `A-` → `AR-` and bump schema_version.
 * Returns a map from old ULID → new ULID for use in citation rewriting.
 */
async function renameArtifacts(
  dataRepoRoot: string,
  dryRun: boolean,
  now: string,
  counts: MutableMigrationCounts,
): Promise<Map<string /* old A-XXX */, string /* new AR-XXX */>> {
  const renameMap = new Map<string, string>();
  const artifactsDir = path.join(dataRepoRoot, 'artifacts');
  const files = await listMarkdownFiles(artifactsDir);

  for (const filePath of files) {
    const basename = path.basename(filePath, '.md');
    // Only `A-<ULID>` matches; `AR-<ULID>` already starts with `A` then `R`,
    // so `startsWith('A-')` is false and is filtered out by this single check.
    if (!basename.startsWith('A-')) continue;

    // basename is `A-<26-char-ULID>`; preserve the ULID body.
    const ulidBody = basename.slice(2);
    if (ulidBody.length !== 26) continue; // Defensive — only ULID-length IDs.

    const newId = `AR-${ulidBody}`;
    const newFilePath = path.join(artifactsDir, `${newId}.md`);

    renameMap.set(basename, newId);

    if (dryRun) {
      counts.artifacts_renamed += 1;
      continue;
    }

    const raw = await readFile(filePath, 'utf8');
    const parsed = parseFrontmatter(raw);
    parsed.frontmatter['id'] = newId;
    parsed.frontmatter['schema_version'] = 2;
    parsed.frontmatter['updated'] = now;
    parsed.frontmatter['updated_by'] = { kind: 'human' };

    // Story 13.2 review-patch HIGH #4: write-to-tmp + atomic-rename + unlink-old.
    // Previous order (writeFile to OLD path then rename to NEW path) created
    // an intermediate state where `A-<ULID>.md` contained `id: AR-<ULID>` —
    // a name/id mismatch reachable on process crash between the two ops.
    // The 3-step pattern below guarantees every crash boundary leaves the
    // filesystem in a re-runnable state with no name/id divergence.
    const tmpPath = `${newFilePath}.migrating`;
    await writeFile(tmpPath, serializeFrontmatter(parsed), 'utf8');
    await rename(tmpPath, newFilePath); // atomic on same FS
    await rm(filePath); // remove old A-XXX.md
    counts.artifacts_renamed += 1;
  }

  return renameMap;
}

/**
 * Phase 3: rewrite `[[artifact:A-<ULID>]]` → `[[artifact:AR-<ULID>]]` in every entity body.
 *
 * Story 13.2 review D6 audit (2026-05-18): no schema in
 * `packages/schema/spec/json-schema/` declares a string field whose value
 * carries a bare `A-<ULID>` reference. Artifact-id references in frontmatter
 * always use the typed `artifact_id`/`current_custodian_id`-style fields with
 * their own `^P-...` or `^AR-...` patterns post-migration. Only the body-text
 * `[[artifact:A-...]]` citation syntax needs rewriting.
 */
async function rewriteCitations(
  dataRepoRoot: string,
  dryRun: boolean,
  now: string,
  counts: MutableMigrationCounts,
): Promise<void> {
  for (const dirName of ENTITY_DIRS) {
    const dir = path.join(dataRepoRoot, dirName);
    const files = await listMarkdownFiles(dir);
    for (const filePath of files) {
      const raw = await readFile(filePath, 'utf8');
      let matchCount = 0;
      const rewrittenBody = raw.replace(ARTIFACT_CITATION_OLD, (_match, ulid: string) => {
        matchCount += 1;
        return `[[artifact:AR-${ulid}]]`;
      });
      if (matchCount === 0) continue;
      counts.citations_rewritten += matchCount;
      if (dryRun) continue;

      // Body did change. Per Story 13.2 review D7: bump updated/updated_by so the
      // audit trail reflects the rewrite (a citation change IS a content change).
      const parsed = parseFrontmatter(rewrittenBody);
      parsed.frontmatter['updated'] = now;
      parsed.frontmatter['updated_by'] = { kind: 'human' };
      await writeFile(filePath, serializeFrontmatter(parsed), 'utf8');
    }
  }
}

interface LegacyMigrationResult {
  attachmentId: string;
  /** True if this Attachment was newly created (false if deduped to an existing one). */
  created: boolean;
}

/**
 * Create (or reuse) an Attachment entity for a legacy attachment-field file reference.
 * Returns the attachment_id (new or existing) and whether it was created.
 */
async function createOrReuseAttachment(
  dataRepoRoot: string,
  binaryRelPath: string,
  attachmentsBySha: AttachmentBySha,
  dryRun: boolean,
  now: string,
  counts: MutableMigrationCounts,
): Promise<LegacyMigrationResult | null> {
  const binaryAbsPath = path.join(dataRepoRoot, binaryRelPath);
  let binaryStat: import('node:fs').Stats;
  try {
    binaryStat = await stat(binaryAbsPath);
  } catch {
    // Referenced binary doesn't exist on disk; can't create an Attachment for it.
    return null;
  }

  const sha = await sha256OfFile(binaryAbsPath);

  // Dedup against existing Attachment entities.
  const existing = attachmentsBySha.get(sha);
  if (existing) {
    return { attachmentId: existing, created: false };
  }

  const ext = path.extname(binaryRelPath);
  const kind = kindForExt(ext) ?? 'bin';
  const mime = defaultMimeForKind(kind);

  const newId = newAttachmentId();

  if (!dryRun) {
    const recordPath = path.join(dataRepoRoot, 'attachment-records', `${newId}.md`);
    const frontmatter: import('../types/frontmatter.js').FrontmatterBase = {
      id: newId,
      type: 'attachment',
      schema_version: 1,
      created: now,
      created_by: { kind: 'human' },
      updated: now,
      updated_by: { kind: 'human' },
      visibility: 'private',
      tags: [],
      kind,
      mime,
      local_path: binaryRelPath,
      sha256: sha,
      size_bytes: binaryStat.size,
      original_filename: path.basename(binaryRelPath),
      // Story 14.3 — required on every Attachment. Migration is text-blind
      // (doesn't run unpdf on migrated PDFs); a follow-up batch can re-extract
      // by setting status: 'pending' if PDF text indexing is desired for
      // migrated content. 'not_applicable' is the safe default for everything
      // else (img/audio/video/text/gedcom/bin).
      extraction_status: kind === 'doc' ? 'pending' : 'not_applicable',
    };
    await mkdir(path.dirname(recordPath), { recursive: true });
    await writeFile(
      recordPath,
      serializeFrontmatter({ frontmatter, body: '' }),
      'utf8',
    );
  }

  // Remember for subsequent dedup in this run.
  attachmentsBySha.set(sha, newId);
  counts.attachments_created_by_kind[kind] += 1;

  return { attachmentId: newId, created: true };
}

/**
 * Phase 4: For each parent entity with a legacy attachment field, create the
 * Attachment entity (or reuse a dedup match) and populate parent.attachments[].
 */
async function migrateLegacyFields(
  dataRepoRoot: string,
  dryRun: boolean,
  now: string,
  counts: MutableMigrationCounts,
  skipped: MigrationSkip[],
): Promise<void> {
  const attachmentsBySha = await loadExistingAttachmentsBySha(dataRepoRoot, skipped);

  // Sources — `image_local_path` (relative path) → Attachment with role: primary_scan
  await migrateEntityKind({
    dataRepoRoot,
    dirName: 'sources',
    role: 'primary_scan',
    legacyField: 'image_local_path',
    resolveBinaryPath: (val) => (typeof val === 'string' && val.length > 0 ? val : null),
    counts,
    skipped,
    attachmentsBySha,
    dryRun,
    now,
    counter: 'sources_migrated',
    externalSkipField: 'external_image_url',
    externalSkipMessage: 'Source has only external_image_url; not migrated (external URL, no local binary).',
  });

  // Artifacts — `attachment_id` (basename only, lives in attachments/img/) → Attachment with role: primary_scan
  await migrateEntityKind({
    dataRepoRoot,
    dirName: 'artifacts',
    role: 'primary_scan',
    legacyField: 'attachment_id',
    resolveBinaryPath: (val) => {
      if (typeof val !== 'string' || val.length === 0) return null;
      // basename only; joined under attachments/img/
      return path.join('attachments', 'img', val);
    },
    counts,
    skipped,
    attachmentsBySha,
    dryRun,
    now,
    counter: 'artifacts_migrated',
  });

  // Persons — `portrait_attachment_id` (basename only, lives in attachments/img/) → Attachment with role: portrait
  await migrateEntityKind({
    dataRepoRoot,
    dirName: 'people',
    role: 'portrait',
    legacyField: 'portrait_attachment_id',
    resolveBinaryPath: (val) => {
      if (typeof val !== 'string' || val.length === 0) return null;
      return path.join('attachments', 'img', val);
    },
    counts,
    skipped,
    attachmentsBySha,
    dryRun,
    now,
    counter: 'persons_migrated',
  });
}

interface MigrateEntityKindOpts {
  dataRepoRoot: string;
  dirName: string;
  role: AttachmentRole;
  legacyField: string;
  resolveBinaryPath: (val: unknown) => string | null;
  counts: MutableMigrationCounts;
  skipped: MigrationSkip[];
  attachmentsBySha: AttachmentBySha;
  dryRun: boolean;
  now: string;
  counter: 'sources_migrated' | 'artifacts_migrated' | 'persons_migrated';
  externalSkipField?: string;
  externalSkipMessage?: string;
}

async function migrateEntityKind(opts: MigrateEntityKindOpts): Promise<void> {
  const dir = path.join(opts.dataRepoRoot, opts.dirName);
  const files = await listMarkdownFiles(dir);

  for (const filePath of files) {
    const raw = await readFile(filePath, 'utf8');
    const parsed = parseFrontmatter(raw);
    const fm = parsed.frontmatter;

    // Idempotency check (Story 13.2 review D3): skip if this entity already
    // has any attachments[] entries. Pre-migration entities have no attachments[];
    // post-migration entities have at least one. Using attachments[] presence
    // (rather than schema_version) lets the Artifact rename phase bump
    // schema_version separately without blocking this phase's legacy-field
    // processing.
    //
    // KNOWN LIMITATION (v0.5 acceptable): if a user manually adds an attachments[]
    // entry to a pre-migration entity between partial runs, the legacy-field
    // migration will skip it. This is not expected for a one-shot migration
    // run on the user's data; documented here so a future iteration can
    // strengthen the check (e.g., per-role-or-sha presence test) if needed.
    const existingArr = fm['attachments'];
    if (Array.isArray(existingArr) && existingArr.length > 0) continue;

    const legacyVal = fm[opts.legacyField];
    const binaryRelPath = opts.resolveBinaryPath(legacyVal);

    if (binaryRelPath === null) {
      // No legacy field → optionally skip with external-only message
      if (
        opts.externalSkipField &&
        opts.externalSkipMessage &&
        typeof fm[opts.externalSkipField] === 'string' &&
        (fm[opts.externalSkipField] as string).length > 0
      ) {
        opts.skipped.push({
          entity_path: path.relative(opts.dataRepoRoot, filePath),
          reason: opts.externalSkipMessage,
        });
      }
      continue;
    }

    const result = await createOrReuseAttachment(
      opts.dataRepoRoot,
      binaryRelPath,
      opts.attachmentsBySha,
      opts.dryRun,
      opts.now,
      opts.counts,
    );

    if (result === null) {
      opts.skipped.push({
        entity_path: path.relative(opts.dataRepoRoot, filePath),
        reason: `Referenced binary not found on disk: ${binaryRelPath}`,
      });
      continue;
    }

    if (result.created) opts.counts.attachments_created += 1;
    else opts.counts.attachments_deduped += 1;

    // Append reference to the parent's attachments[] array.
    // (The idempotency check above guarantees existingArr is undefined or empty here.)
    const attachments = Array.isArray(existingArr) ? [...existingArr] : [];
    attachments.push({ attachment_id: result.attachmentId, role: opts.role });
    fm['attachments'] = attachments;
    fm['schema_version'] = 2;
    fm['updated'] = opts.now;
    fm['updated_by'] = { kind: 'human' };

    if (!opts.dryRun) {
      await writeFile(filePath, serializeFrontmatter(parsed), 'utf8');
    }

    opts.counts[opts.counter] += 1;
  }
}

/** Phase 5: write the fidelity report to `reports/migrations/<id>.md`. */
async function writeFidelityReport(
  dataRepoRoot: string,
  report: MigrationReport,
  dryRun: boolean,
): Promise<string> {
  const reportRelPath = path.join('reports', 'migrations', `${report.migration}.md`);
  const reportAbsPath = path.join(dataRepoRoot, reportRelPath);

  const body = renderReport(report);

  if (!dryRun) {
    await mkdir(path.dirname(reportAbsPath), { recursive: true });
    await writeFile(reportAbsPath, body, 'utf8');
  }
  return reportRelPath;
}

function renderReport(report: MigrationReport): string {
  const lines: string[] = [];
  lines.push(`# Migration: ${report.migration}`);
  lines.push('');
  lines.push(`**Ran at:** ${report.ran_at}`);
  lines.push(`**No-op:** ${report.no_op}`);
  lines.push(`**Dry-run:** ${report.dry_run}`);
  lines.push('');
  lines.push('## Counts');
  lines.push('');
  lines.push('| Field | Count |');
  lines.push('|---|---|');
  for (const [k, v] of Object.entries(report.counts)) {
    lines.push(`| ${k} | ${v} |`);
  }
  lines.push('');
  if (report.skipped.length > 0) {
    lines.push('## Skipped Items');
    lines.push('');
    for (const s of report.skipped) {
      lines.push(`- **${s.entity_path}** — ${s.reason}`);
    }
    lines.push('');
  }
  if (report.errors.length > 0) {
    lines.push('## Errors');
    lines.push('');
    for (const e of report.errors) {
      lines.push(`- ${e}`);
    }
    lines.push('');
  }
  return lines.join('\n');
}

/** Phase 6: atomic git commit. */
async function commitMigration(
  dataRepoRoot: string,
  report: MigrationReport,
  identity: { name: string; email: string } | undefined,
): Promise<string> {
  // Stage only the paths the migration writes (entity dirs, attachment-records,
  // per-format attachment subdirs, fidelity report). Avoids capturing unrelated
  // working-tree noise into the migration commit. Filter to paths that exist
  // on disk so `git add -- nonexistent` doesn't fail the commit.
  const candidatePaths = [
    'artifacts',
    'attachment-records',
    'attachments',
    'people',
    'sources',
    'places',
    'events',
    'reports',
  ];
  const stagePaths: string[] = [];
  for (const p of candidatePaths) {
    try {
      await stat(path.join(dataRepoRoot, p));
      stagePaths.push(p);
    } catch {
      // Skip non-existent paths.
    }
  }
  if (stagePaths.length > 0) {
    await git(dataRepoRoot, ['add', '--', ...stagePaths]);
  }
  const reasoning = `Story 13.2. Forward-only migration. Renamed ${report.counts.artifacts_renamed} Artifact files A- → AR-, created ${report.counts.attachments_created} new Attachment entities (deduped ${report.counts.attachments_deduped}), rewrote ${report.counts.citations_rewritten} citations. Schema version 1 → 2 on migrated entities. Binaries on disk unchanged; legacy fields stay populated (cleared by a future schema-bump migration). Provenance kind=human because v0.5 has no migration-typed provenance; the migration commit + this reasoning note are the audit trail.`;
  const meta: CommitMeta = {
    operation: 'migrate',
    scope: 'story-13.2',
    summary: 'attachments as first-class entities + Artifact AR- prefix',
    requestId: newRequestId(),
    provenance: { kind: 'human' },
    reasoning,
  };
  const sha = (await gitCommit(dataRepoRoot, meta, identity)).trim();
  return sha;
}

/**
 * Whether the migration touched real entity data (false = no-op detection).
 *
 * `subdirs_created` is intentionally excluded: creating empty per-format
 * subdirectories alone is not a meaningful migration result — without entity
 * changes, those subdirs (which are not tracked by git when empty anyway)
 * should not trigger a commit on a fresh repo.
 */
function hasChanges(counts: MutableMigrationCounts): boolean {
  return (
    counts.artifacts_renamed > 0 ||
    counts.attachments_created > 0 ||
    counts.sources_migrated > 0 ||
    counts.artifacts_migrated > 0 ||
    counts.persons_migrated > 0 ||
    counts.citations_rewritten > 0
  );
}

/** Capture the current HEAD sha (or null if the repo has no commits yet). */
async function safeHeadSha(dataRepoRoot: string): Promise<string | null> {
  try {
    return (await git(dataRepoRoot, ['rev-parse', 'HEAD'])).trim();
  } catch {
    return null;
  }
}

/** Story 13.2 review D2: roll the working tree back to pre-migration state. */
async function rollbackToPreMigration(
  dataRepoRoot: string,
  preMigrationSha: string | null,
): Promise<void> {
  if (preMigrationSha) {
    await git(dataRepoRoot, ['reset', '--hard', preMigrationSha]);
  } else {
    // No prior commits — best we can do is discard staged + working changes.
    await git(dataRepoRoot, ['checkout', '--', '.']);
  }
  // Drop untracked files the migration may have written (e.g. attachment-records/).
  await git(dataRepoRoot, ['clean', '-fd']);
}

/** Whether this migration has already run on the repo (its fidelity report is there). */
async function migrationAlreadyRan(dataRepoRoot: string): Promise<boolean> {
  return stat(path.join(dataRepoRoot, 'reports', 'migrations', `${MIGRATION_ID}.md`)).then(
    () => true,
    () => false,
  );
}

async function run(opts: MigrationOptions): Promise<MigrationReport> {
  // Story 26.6: this migration predates the hash-bucket layout and walks the
  // flat entity folders itself. It only ever applies to a repo from before
  // May 2026, which is flat; on a bucketed repo it refuses rather than seeing
  // nothing and reporting success.
  if (repoLayout(opts.dataRepoRoot) !== 'flat') {
    throw new Error(
      'migration 2026-05-18-attachments-as-entities reads the flat entity folders; this repo uses the bucketed layout (.ancestry-layout.json), so the migration does not apply',
    );
  }
  const now = opts.now ? opts.now() : new Date().toISOString();
  const dryRun = opts.dryRun === true;
  const counts = emptyCounts();
  const skipped: MigrationSkip[] = [];
  const errors: string[] = [];

  // Story 13.2 review D2: capture pre-migration HEAD so a mid-sweep failure
  // can roll the working tree back to a clean state. Without this, a partial
  // failure leaves uncommitted on-disk changes that contradict the "atomic
  // commit" guarantee.
  const preMigrationSha = dryRun ? null : await safeHeadSha(opts.dataRepoRoot);

  counts.pre_entity_count = await countEntityFiles(opts.dataRepoRoot);

  try {
    await ensureSubdirs(opts.dataRepoRoot, dryRun, counts);
    // Story 35.5 review: once this migration has run (its report is in the
    // repo), every `A-` artifact is one created after it. Those ids are valid
    // forever and must never be renamed (NFR13), so a re-run leaves them and
    // their `[[artifact:A-…]]` citations alone.
    if (!(await migrationAlreadyRan(opts.dataRepoRoot))) {
      await renameArtifacts(opts.dataRepoRoot, dryRun, now, counts);
      await rewriteCitations(opts.dataRepoRoot, dryRun, now, counts);
    }
    await migrateLegacyFields(opts.dataRepoRoot, dryRun, now, counts, skipped);
  } catch (err) {
    errors.push((err as Error).message);
    if (!dryRun) {
      try {
        await rollbackToPreMigration(opts.dataRepoRoot, preMigrationSha);
      } catch (rollbackErr) {
        errors.push(`Rollback failed: ${(rollbackErr as Error).message}`);
      }
    }
  }

  counts.post_entity_count = await countEntityFiles(opts.dataRepoRoot);

  const noOp = !hasChanges(counts);

  const report: MigrationReport = {
    migration: MIGRATION_ID,
    ran_at: now,
    no_op: noOp,
    dry_run: dryRun,
    counts,
    skipped,
    errors,
  };

  if (dryRun || noOp || errors.length > 0) {
    return report;
  }

  await writeFidelityReport(opts.dataRepoRoot, report, dryRun);
  const commit_sha = await commitMigration(opts.dataRepoRoot, report, opts.identity);
  return { ...report, commit_sha };
}

export const migration: Migration = {
  id: MIGRATION_ID,
  description: 'Story 13.2 — attachments as first-class entities + Artifact A- → AR- prefix rename. Forward-only, idempotent.',
  run,
};
