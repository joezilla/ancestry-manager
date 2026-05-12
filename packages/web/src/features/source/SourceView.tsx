import { useState } from 'react';
import { Box, Divider, Skeleton, Typography } from '@mui/material';
import { useParams } from 'react-router';
import { useSourceDetail } from './use-source-detail';
import { SourceMetadata } from './SourceMetadata';
import { BacklinksPanel } from '../person/BacklinksPanel';
import { ApiError, ERROR_TYPES } from '../../api';
import { ProblemDetailsDisplay } from '../../ui';
import { getAttachmentUrl } from '../../api/entities';
import type { SourceFrontmatter } from '../person/types';

/**
 * Story 3.1 review P5: only allow `http(s):` URLs for `external_image_url`.
 * `data:`/`javascript:`/`file:` schemes are silently dropped — the SPA then
 * falls through to the "(no image attached)" placeholder. This is a
 * defense-in-depth check; the schema's `format: 'uri'` is informational only.
 */
function isSafeExternalImageUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

/**
 * Story 3.1 — Source Detail page.
 *
 * Layout: title + stable id, image (or "no image" placeholder), metadata
 * panel, backlinks. The image takes layout precedence — it's why most users
 * visit a Source page. The metadata + backlinks sit below on narrow screens
 * and to the side on wide ones.
 *
 * Edits arrive in Story 3.4 (metadata) + 3.2/3.3 (regions + attachments).
 */
export function SourceView() {
  const { id } = useParams<{ id: string }>();
  const { entityQuery, backlinksQuery } = useSourceDetail(id);

  if (entityQuery.isError) {
    const err = entityQuery.error;
    const apiErr = err instanceof ApiError ? err : null;
    if (apiErr && apiErr.problem.type === ERROR_TYPES.not_found) {
      return <NotFoundSurface id={id} />;
    }
    return <ProblemDetailsDisplay error={err} />;
  }

  const source = entityQuery.data?.data.frontmatter;
  const isLoading = entityQuery.isLoading || !source;
  // P13: only render the spacer Divider before the backlinks panel when the
  // panel will actually surface content. The panel renders nothing for an
  // empty + non-loading + non-error state; a stray Divider above it looks
  // like the page broke.
  const showBacklinksDivider =
    backlinksQuery.isLoading ||
    backlinksQuery.isError ||
    (backlinksQuery.data?.data.backlinks?.length ?? 0) > 0;

  return (
    <Box>
      {isLoading ? (
        // P10: accessibility — name the loading region so a screen reader
        // announces it. role="status" + aria-busy=true is the standard
        // pattern for a transient loading region.
        <Box role="status" aria-busy="true" aria-label="Loading source">
          <Skeleton variant="text" width="50%" height={56} />
        </Box>
      ) : (
        <SourceHeading source={source!} />
      )}

      <Divider sx={{ my: 3 }} />

      <Box sx={{ display: 'grid', gridTemplateColumns: { md: '2fr 1fr' }, gap: 4 }}>
        <Box>
          {isLoading ? (
            <Box role="status" aria-busy="true" aria-label="Loading source image">
              <Skeleton variant="rectangular" width="100%" height={400} />
            </Box>
          ) : (
            <SourceImage source={source!} />
          )}
        </Box>
        <Box>
          {isLoading ? (
            <Box
              role="status"
              aria-busy="true"
              aria-label="Loading source metadata"
              sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}
            >
              {Array.from({ length: 6 }).map((_, i) => (
                <Skeleton key={i} variant="text" width={`${80 - i * 5}%`} />
              ))}
            </Box>
          ) : (
            <SourceMetadata frontmatter={source!} />
          )}
          {showBacklinksDivider && <Divider sx={{ my: 3 }} />}
          <BacklinksPanel
            backlinks={backlinksQuery.data?.data.backlinks}
            isLoading={backlinksQuery.isLoading}
            error={backlinksQuery.error}
          />
        </Box>
      </Box>
    </Box>
  );
}

interface HeadingProps {
  source: SourceFrontmatter;
}

function SourceHeading({ source }: HeadingProps) {
  const title = source.title?.trim() ? source.title : 'Untitled Source';
  return (
    <>
      <Typography variant="h4" component="h1">
        {title}
      </Typography>
      <Typography
        component="code"
        variant="caption"
        sx={{ display: 'block', fontFamily: 'monospace', color: 'text.secondary', mt: 0.5 }}
      >
        {source.id}
      </Typography>
    </>
  );
}

function SourceImage({ source }: HeadingProps) {
  // P16: treat whitespace-only or empty image_local_path as absent so a
  // buggy migration doesn't produce `/api/attachment?path=` and a
  // broken-image icon.
  const localPath = source.image_local_path?.trim() ? source.image_local_path : undefined;
  const externalRaw = source.external_image_url?.trim() ? source.external_image_url : undefined;
  // P5: scheme-validate the external URL. Unsafe values fall through to the
  // placeholder rather than rendering `data:`/`javascript:` URIs.
  const externalUrl =
    externalRaw && isSafeExternalImageUrl(externalRaw) ? externalRaw : undefined;

  // P7: track <img> load failures so we can swap in the placeholder + caption
  // instead of leaving the broken-image icon visible.
  const [loadError, setLoadError] = useState(false);
  const alt = source.title
    ? `Image of ${source.title}`
    : `Image of Source ${source.id}`;

  const sxImage = {
    maxWidth: '100%',
    maxHeight: '70vh',
    objectFit: 'contain',
    display: 'block',
  } as const;

  if (localPath && !loadError) {
    return (
      <Box
        component="img"
        src={getAttachmentUrl(localPath)}
        alt={alt}
        onError={() => setLoadError(true)}
        sx={sxImage}
      />
    );
  }
  if (externalUrl && !loadError) {
    return (
      <Box
        component="img"
        src={externalUrl}
        alt={alt}
        onError={() => setLoadError(true)}
        // P5: don't leak "user viewed Source X" to the external host.
        referrerPolicy="no-referrer"
        loading="lazy"
        sx={sxImage}
      />
    );
  }

  // P7: explicit caption when an image was specified but failed to load —
  // avoids "did the page break?" ambiguity. The bare "(no image attached)"
  // covers the genuinely-empty case.
  const caption = loadError
    ? 'Could not load image (broken or missing source)'
    : '(no image attached)';
  return (
    <Box
      sx={{
        py: 4,
        px: 2,
        border: 1,
        borderColor: 'divider',
        borderStyle: 'dashed',
        textAlign: 'center',
        color: 'text.secondary',
      }}
      role={loadError ? 'alert' : undefined}
    >
      <Typography variant="body2">{caption}</Typography>
    </Box>
  );
}

function NotFoundSurface({ id }: { id: string | undefined }) {
  return (
    <Box>
      <Typography variant="h4" component="h1" gutterBottom>
        Source not found
      </Typography>
      <Typography variant="body1" color="text.secondary">
        No Source entity exists for id {id ?? '(missing)'} in the archive.
      </Typography>
    </Box>
  );
}
