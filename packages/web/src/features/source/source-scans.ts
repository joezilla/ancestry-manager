import { useQueries } from '@tanstack/react-query';
import { getAttachmentEntity, getAttachmentUrl, attachmentFileUrl } from '../../api/entities';
import { sortByRolePriority } from '../attachments';
import type { Region, SourceFrontmatter } from '../person/types';

/**
 * Story 20.5 — the images of a Source that regions can be drawn on.
 *
 * A Source has at most one legacy image (`image_local_path` /
 * `external_image_url`, pre-Epic 13) plus any image Attachments in
 * `attachments[]`. The Story 13.2 migration kept `image_local_path` and also
 * created an Attachment for the same file, so that pair is ONE scan.
 *
 * Regions name their scan with `attachment_id`. Regions without one (drawn
 * before Story 20.5) belong to the default scan: the legacy image if there is
 * one, else the first image attachment by role priority.
 */
export interface Scan {
  /** Stable key: the attachment id, or 'legacy' for a legacy-only image. */
  key: string;
  /** Short name: the caption if there is one, else the file name. */
  label: string;
  /** The parent's caption for the attachment, when set. */
  caption?: string;
  imageUrl: string;
  /** The Attachment this scan is, when it is one. Stamped on new regions. */
  attachmentId?: string;
  /** Regions without an attachment_id show here. */
  isDefault: boolean;
}

export interface ImageAttachmentInfo {
  id: string;
  /** Git records only (Story 26.4: blob records have none); used to match the legacy image. */
  local_path?: string | undefined;
  label: string;
  caption?: string;
}

/** Pure part of the scan list (tested without React). */
export function buildScans(
  legacy: { imageUrl: string; localPath?: string } | null,
  images: ImageAttachmentInfo[],
): Scan[] {
  const scans: Scan[] = [];
  let legacyMatched = false;
  for (const img of images) {
    const isLegacy = legacy !== null && legacy.localPath !== undefined && img.local_path !== undefined && legacy.localPath === img.local_path;
    if (isLegacy) legacyMatched = true;
    scans.push({
      key: img.id,
      label: img.label,
      ...(img.caption ? { caption: img.caption } : {}),
      // Story 26.4b: by id — works for blob records too.
      imageUrl: attachmentFileUrl({ attachment_id: img.id }),
      attachmentId: img.id,
      isDefault: false,
    });
  }
  if (legacy && !legacyMatched) {
    scans.unshift({ key: 'legacy', label: 'Main image', imageUrl: legacy.imageUrl, isDefault: false });
  }
  // Default: the legacy image (matched or not), else the first attachment.
  const legacyIdx = legacy
    ? scans.findIndex((s) =>
        s.key === 'legacy' ||
        images.some((i) => i.id === s.attachmentId && i.local_path !== undefined && i.local_path === legacy.localPath),
      )
    : -1;
  const def = legacyIdx >= 0 ? legacyIdx : 0;
  if (scans[def]) scans[def] = { ...scans[def], isDefault: true };
  return scans;
}

/** The regions drawn on `scan`. */
export function regionsForScan(regions: readonly Region[], scan: Scan | undefined): Region[] {
  if (!scan) return [...regions];
  return regions.filter((r) =>
    r.attachment_id !== undefined ? r.attachment_id === scan.attachmentId : scan.isDefault,
  );
}

/**
 * Merge the annotator's edited view of one scan back into the full region
 * list: other scans' regions are kept as they are, and regions created on
 * this scan are stamped with its attachment id.
 */
export function mergeScanRegions(
  all: readonly Region[],
  scan: Scan | undefined,
  nextForScan: readonly Region[],
): Region[] {
  if (!scan) return [...nextForScan];
  const before = new Set(regionsForScan(all, scan).map((r) => r.id));
  const others = all.filter((r) => !before.has(r.id));
  const stamped = nextForScan.map((r) =>
    before.has(r.id) || r.attachment_id !== undefined || scan.attachmentId === undefined
      ? r
      : { ...r, attachment_id: scan.attachmentId },
  );
  return [...others, ...stamped];
}

/** Whether a URL's path ends in an image file extension. */
export function looksLikeImageUrl(url: string): boolean {
  try {
    return /\.(jpe?g|png|gif|webp|avif|bmp|tiff?)$/i.test(new URL(url).pathname);
  } catch {
    return false;
  }
}

/**
 * Story 3.1 review P5 (moved here in Story 20.5): only allow `http(s):` URLs
 * for `external_image_url`; `data:`/`javascript:`/`file:` are dropped.
 */
export function isSafeExternalImageUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

/** The scans of a Source (fetches its attachments to find the images). */
export function useSourceScans(source: SourceFrontmatter): {
  scans: Scan[];
  loading: boolean;
  /** An external link that is a web page (an archive's viewer), not an image. */
  externalPage?: string;
  /** Document (PDF) attachments, in role order. */
  documents: string[];
} {
  const refs = sortByRolePriority(source.attachments ?? []);
  const results = useQueries({
    queries: refs.map((ref) => ({
      queryKey: ['attachment', ref.attachment_id] as const,
      queryFn: ({ signal }: { signal: AbortSignal }) => getAttachmentEntity(ref.attachment_id, { signal }),
      staleTime: Infinity,
    })),
  });

  const images: ImageAttachmentInfo[] = [];
  const documents: string[] = [];
  results.forEach((r, i) => {
    const fm = r.data?.data.frontmatter;
    const ref = refs[i]!;
    if (fm && fm.kind === 'doc') documents.push(ref.attachment_id);
    if (fm && fm.kind === 'img') {
      images.push({
        id: ref.attachment_id,
        ...(typeof fm.local_path === 'string' ? { local_path: fm.local_path } : {}),
        label: ref.caption?.trim() || fm.original_filename || `Scan ${images.length + 1}`,
        ...(ref.caption?.trim() ? { caption: ref.caption.trim() } : {}),
      });
    }
  });

  const localPath = source.image_local_path?.trim() ? source.image_local_path : undefined;
  const externalRaw = source.external_image_url?.trim() ? source.external_image_url : undefined;
  const externalUrl = externalRaw && isSafeExternalImageUrl(externalRaw) ? externalRaw : undefined;
  // An external URL is only a scan if it points at an image file. Imports
  // put viewer pages there (ArkivDigital, a claude.ai transcript page): those
  // are returned as `externalPage` so the page can link to them instead of
  // showing a broken image.
  const loading = results.some((r) => r.isLoading);
  const externalIsScan = externalUrl !== undefined && looksLikeImageUrl(externalUrl);
  const legacyUrl = localPath ? getAttachmentUrl(localPath) : externalIsScan ? externalUrl : undefined;
  const externalPage = externalUrl !== undefined && !externalIsScan ? externalUrl : undefined;
  const legacy = legacyUrl ? { imageUrl: legacyUrl, ...(localPath ? { localPath } : {}) } : null;

  return { scans: buildScans(legacy, images), loading, documents, ...(externalPage ? { externalPage } : {}) };
}

/**
 * The document shown in the Source page's main viewer: with no scan image,
 * the first PDF takes the place of "no image attached" (and is not repeated
 * in the attachment list). A stored PDF wins over an external link: the link
 * is often where the PDF was downloaded from (a wiki, an archive), and the
 * local copy is the one to read and page through.
 */
export function mainDocumentId(s: { scans: Scan[]; loading: boolean; documents: string[] }): string | null {
  if (s.loading || s.scans.length > 0) return null;
  return s.documents[0] ?? null;
}
