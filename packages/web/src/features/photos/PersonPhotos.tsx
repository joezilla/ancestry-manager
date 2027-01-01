import { Box, Typography } from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { Link } from '../../ui/Link';
import { SectionHeading, formatDateText } from '../../ui';
import { findPhotos, imageRefUrl, photoKeys } from '../../api/photos';
import { UploadPendingBadge } from '../attachments/UploadPendingBadge';
import { AttachmentThumb } from '../attachments/AttachmentThumb';

/** Epic 24 — on a person's Gallery tab: album photos they are tagged in. */
export function PersonPhotos({ personId }: { personId: string }) {
  const q = useQuery({
    queryKey: photoKeys.find({ person_id: personId }),
    queryFn: ({ signal }) => findPhotos({ person_id: personId, limit: 200 }, { signal }),
  });
  const rows = q.data?.data.rows ?? [];
  if (!rows.length) return null;
  return (
    <Box component="section" sx={{ mt: 4 }} aria-labelledby="gallery-photos-heading" data-testid="person-photos">
      <SectionHeading id="gallery-photos-heading" component="h3" count={q.data?.data.total ?? rows.length} meta="album photos they are tagged in">
        Photos
      </SectionHeading>
      <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))', gap: 1.5 }}>
        {rows.map((p) => (
          <Box key={p.id} component={Link} to={`/photos/${p.id}`} sx={{ display: 'block', textDecoration: 'none', color: 'inherit' }}>
            <Box sx={{ position: 'relative', aspectRatio: '1 / 1', borderRadius: 'var(--radius-md)', overflow: 'hidden', backgroundColor: 'var(--neutral-94)' }}>
              <UploadPendingBadge sha256={p.front.sha256} overlay />
              {imageRefUrl(p.front) && (
                <AttachmentThumb attachmentId={p.front.attachment_id} alt={p.display_name} sx={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
              )}
            </Box>
            <Typography variant="caption" sx={{ color: 'var(--fg-2)', display: 'block', mt: 0.5 }} noWrap>
              {p.date ? formatDateText(p.date) : p.display_name}
            </Typography>
          </Box>
        ))}
      </Box>
    </Box>
  );
}
