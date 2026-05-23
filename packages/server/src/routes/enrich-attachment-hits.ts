/**
 * Story 14.6 — Enrich `AttachmentHit[]` (from `searchAttachments` in
 * Story 14.3) with parent-entity attribution + Attachment-entity metadata
 * (filename, kind, mime) so the SPA can render the "in Source S-XXXX"
 * deep-link rows on the search-results page.
 *
 * Three guarantees:
 *   1. **Dedup per attachment** — group hits by `attachment_id`, keep
 *      top-`limit_per_attachment` (default 3) ranked pages per attachment.
 *      Prevents a 200-page PDF from flooding 200 result rows.
 *   2. **Orphan-FTS-row skip** — if the parent Attachment entity is gone
 *      (entity deleted but FTS rows weren't cleaned up — possible if
 *      Story 14.3's index lifecycle has a gap), silently skip with a
 *      single info log line.
 *   3. **Stable ordering** — surviving groups are ordered by their best
 *      (lowest) `rank`; within a group, pages are ordered by ascending
 *      page_number.
 *
 * Privacy floor: log lines emit field NAMES + counts only — never
 * snippet content or extracted text values.
 */

import { findAttachmentParents, type AttachmentHit, type AttachmentParent, readEntity } from '@ancestry-manager/core';
import type { ServerContext } from '../context.js';

export interface AttachmentHitWithParent {
  attachment_id: string;
  page_number: number;
  snippet: string;
  rank: number;
  sha256_of_content: string;
  /** May be empty when the attachment is unbound to any entity. */
  parents: AttachmentParent[];
  /** From Attachment.frontmatter.original_filename (may be absent). */
  attachment_filename?: string;
  /** From Attachment.frontmatter.kind. */
  attachment_kind?: string;
  /** From Attachment.frontmatter.mime. */
  attachment_mime?: string;
  /** From Attachment.frontmatter.page_count (PDFs only). */
  page_count?: number;
}

export interface EnrichOptions {
  /** Max page-hits surfaced per attachment_id. Default 3. */
  limit_per_attachment?: number;
}

const DEFAULT_LIMIT_PER_ATTACHMENT = 3;

export async function enrichAttachmentHits(
  ctx: ServerContext,
  hits: AttachmentHit[],
  opts: EnrichOptions = {},
): Promise<AttachmentHitWithParent[]> {
  const cap = Math.max(1, opts.limit_per_attachment ?? DEFAULT_LIMIT_PER_ATTACHMENT);

  // 1. Group by attachment_id; collect best rank per group for sorting.
  const byId = new Map<string, AttachmentHit[]>();
  for (const hit of hits) {
    const arr = byId.get(hit.attachmentId);
    if (arr) arr.push(hit);
    else byId.set(hit.attachmentId, [hit]);
  }

  // 2. Per group: take top-`cap` by rank (lower = better) — BEFORE the
  //    parallel readEntity fan-out so we don't waste reads on hits we'll
  //    drop. Compute best rank per group for cross-group ordering.
  type Plan = {
    attachment_id: string;
    bestRank: number;
    topHits: AttachmentHit[];
  };
  const plans: Plan[] = [];
  for (const [attachment_id, groupHits] of byId.entries()) {
    const sortedByRank = [...groupHits].sort((a, b) => a.rank - b.rank);
    const top = sortedByRank.slice(0, cap);
    plans.push({
      attachment_id,
      bestRank: top[0]?.rank ?? Number.POSITIVE_INFINITY,
      topHits: top,
    });
  }

  // 3. Parallel readEntity per group (review patch P3 — was sequential
  //    N+1). Skip groups whose readEntity fails (ENOENT → orphan FTS row;
  //    other errno → don't 500 the whole search, log warn + skip).
  type EnrichedGroup = {
    attachment_id: string;
    bestRank: number;
    topHits: AttachmentHit[];
    parents: AttachmentParent[];
    filename?: string;
    kind?: string;
    mime?: string;
    pageCount?: number;
  } | null;

  const enrichedGroups: EnrichedGroup[] = await Promise.all(
    plans.map(async (plan): Promise<EnrichedGroup> => {
      try {
        const entity = await readEntity(
          ctx.dataRepoRoot,
          'attachment',
          plan.attachment_id,
        );
        const fm = entity.frontmatter as Record<string, unknown>;
        // Review patch P6 — filter parents with null entity_type (LEFT
        // JOIN surfaces them when the entity row was deleted but the ref
        // lingered). Rendering a link to a deleted entity is worse than
        // dropping the parent.
        const parents = findAttachmentParents(ctx.index, plan.attachment_id).filter(
          (p) => p.entity_type !== null,
        );
        return {
          attachment_id: plan.attachment_id,
          bestRank: plan.bestRank,
          topHits: plan.topHits,
          parents,
          ...(typeof fm.original_filename === 'string'
            ? { filename: fm.original_filename }
            : {}),
          ...(typeof fm.kind === 'string' ? { kind: fm.kind } : {}),
          ...(typeof fm.mime === 'string' ? { mime: fm.mime } : {}),
          ...(typeof fm.page_count === 'number' ? { pageCount: fm.page_count } : {}),
        };
      } catch (err) {
        const code = (err as NodeJS.ErrnoException).code;
        if (code === 'ENOENT') {
          // Orphan FTS row — entity gone but rows lingered.
          // Review patch P8 — `fts_row_count` (was misleading `page_count`).
          ctx.logger.info(
            {
              msg: 'orphan_attachment_fts',
              attachment_id: plan.attachment_id,
              fts_row_count: plan.topHits.length,
            },
            'orphan_attachment_fts',
          );
          return null;
        }
        // Review patch P2 — non-ENOENT errors must NOT 500 the whole
        // search. A single corrupt attachment .md (YAML parse, EACCES,
        // EISDIR, etc.) was bringing down every search request,
        // including the regular entity hits. Log warn + skip the group.
        ctx.logger.warn(
          {
            msg: 'attachment_enrichment_failed',
            attachment_id: plan.attachment_id,
            error_code: code ?? 'unknown',
            error_message: err instanceof Error ? err.message : String(err),
          },
          'attachment_enrichment_failed',
        );
        return null;
      }
    }),
  );

  // 4. Cross-group ordering — by best rank first; pages within group by
  //    ascending page_number. Plans that lost their readEntity (orphans +
  //    failures) get filtered out here.
  const surviving = enrichedGroups.filter((g): g is NonNullable<EnrichedGroup> => g !== null);
  surviving.sort((a, b) => a.bestRank - b.bestRank);

  const enriched: AttachmentHitWithParent[] = [];
  for (const group of surviving) {
    const pagesAsc = [...group.topHits].sort((a, b) => a.pageNumber - b.pageNumber);
    for (const hit of pagesAsc) {
      enriched.push({
        attachment_id: group.attachment_id,
        page_number: hit.pageNumber,
        snippet: hit.snippet,
        rank: hit.rank,
        sha256_of_content: hit.sha256OfContent,
        parents: group.parents,
        ...(group.filename !== undefined ? { attachment_filename: group.filename } : {}),
        ...(group.kind !== undefined ? { attachment_kind: group.kind } : {}),
        ...(group.mime !== undefined ? { attachment_mime: group.mime } : {}),
        ...(group.pageCount !== undefined ? { page_count: group.pageCount } : {}),
      });
    }
  }
  return enriched;
}
