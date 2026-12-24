import { useQueries } from '@tanstack/react-query';
import { getAttachmentEntity, getAttachmentUrl, attachmentFileUrl } from '../../api/entities';
import { sortByRolePriority } from '../attachments';
import { looksLikeImageUrl } from './source-scans';
import type { Evidence, Region, SourceFrontmatter } from '../person/types';

/** How many attachments to look at when hunting for an image. */
const MAX_CANDIDATES = 8;

export interface EvidenceImage {
  /** Image URL to show, or null when the Source has none. */
  url: string | null;
  /** The attachment shown, when it is one. */
  attachmentId?: string;
  /** The evidence's region, when it is drawn on the image shown. */
  region: Region | null;
  /** An external link that is an archive's viewer page, not an image. */
  externalPage?: string;
  loading: boolean;
}

/**
 * The picture to show for a piece of Evidence (the evidence peek, and any
 * other preview): the scans the evidence cites (`attachment_ids`), then its
 * region's scan, then the Source's primary scan and other image attachments
 * by role, then a legacy local image, then an external URL that IS an image.
 * An external URL that is a web page (ArkivDigital's viewer) is returned as
 * `externalPage`, never as an image.
 */
export function useEvidenceImage(
  source: SourceFrontmatter | null | undefined,
  evidence: Evidence | null | undefined,
): EvidenceImage {
  const region =
    evidence?.region_id && source ? (source.regions ?? []).find((r) => r.id === evidence.region_id) ?? null : null;

  const ordered: string[] = [];
  const push = (id: string | undefined) => {
    if (id && !ordered.includes(id)) ordered.push(id);
  };
  for (const id of evidence?.attachment_ids ?? []) push(id);
  push(region?.attachment_id);
  for (const ref of sortByRolePriority(source?.attachments ?? [])) push(ref.attachment_id);
  const candidates = ordered.slice(0, MAX_CANDIDATES);

  const results = useQueries({
    queries: candidates.map((id) => ({
      queryKey: ['attachment', id] as const,
      queryFn: ({ signal }: { signal: AbortSignal }) => getAttachmentEntity(id, { signal }),
      staleTime: Infinity,
    })),
  });

  // First candidate, in priority order, that resolves to an image. Wait for
  // earlier candidates before settling on a later one, so the choice doesn't
  // jump as queries land.
  let chosen: { id: string; url: string } | null = null;
  let pending = false;
  for (let i = 0; i < candidates.length; i += 1) {
    const r = results[i];
    if (!r || r.isLoading) {
      pending = true;
      break;
    }
    const fm = r.data?.data.frontmatter;
    // Story 26.4b: any image record, by id (blob records have no local_path).
    if (fm && fm.kind === 'img') {
      chosen = { id: candidates[i]!, url: attachmentFileUrl({ attachment_id: candidates[i]! }) };
      break;
    }
  }

  const ext = source?.external_image_url?.trim() || undefined;
  const externalPage = ext && !looksLikeImageUrl(ext) ? ext : undefined;

  if (chosen) {
    // Draw the region only on the image it belongs to (regions without an
    // attachment_id belong to the Source's main image: the first choice).
    const onThisImage = region
      ? region.attachment_id
        ? region.attachment_id === chosen.id
        : true
      : false;
    return { url: chosen.url, attachmentId: chosen.id, region: onThisImage ? region : null, loading: false };
  }
  if (pending) return { url: null, region: null, loading: true };

  const local = source?.image_local_path?.trim();
  if (local) return { url: getAttachmentUrl(local), region, loading: false };
  if (ext && looksLikeImageUrl(ext)) return { url: ext, region, loading: false };
  return { url: null, region: null, loading: false, ...(externalPage ? { externalPage } : {}) };
}
