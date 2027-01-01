import {
  Alert,
  Box,
  Button,
  ButtonBase,
  Chip,
  MenuItem,
  Skeleton,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { Link as RouterLink } from '../../ui/Link';
import { EntityLink, Icon, ProblemDetailsDisplay, SectionHeading, formatDateText } from '../../ui';
import {
  attachPortraitToPerson,
  bulkApproveStagedWrites,
  getAttachmentThumbnailUrl,
  attachmentFileUrl,
  getAttachmentUrl,
  getPersonGallery,
  updateConclusion,
  updatePersonAttachments,
  type GalleryItem,
} from '../../api/entities';
import { newRequestId } from '../../api/types';
import { PersonPhotos } from '../photos/PersonPhotos';
import { MediaViewerDialog, UploadPendingBadge } from '../attachments';
import { AttachmentThumb } from '../attachments/AttachmentThumb';
import { ICON_FOR_KIND, KIND_LABEL } from './modals/upload-helpers';
import type { AttachmentKind } from './modals/attachment-rules';
import { factLabel } from './FactCard';
import { GalleryUploadModal } from './GalleryUploadModal';
import { invalidatePersonQueries, PERSON_QUERY_KEYS } from './person-query-keys';
import type { Conclusion, PersonFrontmatter } from './types';
import { Can } from '../../auth/Can';
import { useCan } from '../../auth/use-can';

/**
 * Story 21.6 — the person's Gallery (Ancestry-style): their own media and
 * the media on their facts, plus the scans of the sources that back them.
 * Browse in a viewer; manage the person's own items (caption, profile photo,
 * link to a fact, remove) and upload new ones. Every change is a staged
 * write; the bar at the top approves this tab's pending changes in one go.
 */

type Filter = 'all' | 'photos' | 'documents' | 'on-facts' | 'not-on-facts';
const FILTERS: Array<{ id: Filter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'photos', label: 'Photos' },
  { id: 'documents', label: 'Documents' },
  { id: 'on-facts', label: 'On facts' },
  { id: 'not-on-facts', label: 'Not on a fact' },
];

const matches = (i: GalleryItem, f: Filter) =>
  f === 'all' ||
  (f === 'photos' && i.kind === 'img') ||
  (f === 'documents' && i.kind !== 'img') ||
  (f === 'on-facts' && i.facts.length > 0) ||
  (f === 'not-on-facts' && i.facts.length === 0);

const basename = (p: string) => p.slice(p.lastIndexOf('/') + 1);

export function GalleryTab({ person, isLoading }: { person: PersonFrontmatter | undefined; isLoading: boolean }) {
  const personId = person?.id;
  const qc = useQueryClient();
  const gallery = useQuery({
    queryKey: PERSON_QUERY_KEYS.gallery(personId ?? ''),
    queryFn: ({ signal }) => getPersonGallery(personId!, { signal }),
    enabled: !!personId,
  });
  const [filter, setFilter] = useState<Filter>('all');
  const [viewing, setViewing] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [pending, setPending] = useState<string[]>([]);
  const [approving, setApproving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const data = gallery.data?.data;
  const items = useMemo(() => (data?.items ?? []).filter((i) => matches(i, filter)), [data, filter]);
  const sourceGroups = useMemo(
    () =>
      (data?.from_sources ?? [])
        .map((g) => ({ ...g, items: g.items.filter((i) => matches(i, filter)) }))
        .filter((g) => g.items.length > 0),
    [data, filter],
  );
  const byId = useMemo(() => {
    const m = new Map<string, { item: GalleryItem; source?: { id: string; title: string | null } }>();
    for (const i of data?.items ?? []) m.set(i.attachment_id, { item: i });
    for (const g of data?.from_sources ?? []) {
      for (const i of g.items) if (!m.has(i.attachment_id)) m.set(i.attachment_id, { item: i, source: { id: g.source_id, title: g.title } });
    }
    return m;
  }, [data]);
  const viewerIds = useMemo(() => [...items, ...sourceGroups.flatMap((g) => g.items)].map((i) => i.attachment_id), [items, sourceGroups]);

  const track = (requestId: string | undefined) => {
    if (requestId) setPending((p) => (p.includes(requestId) ? p : [...p, requestId]));
  };
  const run = async (fn: () => Promise<{ data: { request_id?: string } }>) => {
    setError(null);
    try {
      const res = await fn();
      track(res.data.request_id);
    } catch (e) {
      setError((e as Error).message || 'That change could not be staged');
    }
  };

  const approveAll = async () => {
    setApproving(true);
    setError(null);
    try {
      const res = await bulkApproveStagedWrites({ staged_request_ids: pending, human_reasoning: 'Approved from the gallery' });
      const failed = res.data.per_item.filter((p) => p.status === 'failed');
      setPending(failed.map((f) => f.staged_request_id));
      if (failed.length > 0) setError(`${failed.length} change${failed.length === 1 ? '' : 's'} could not be applied; see the Review queue.`);
      if (personId) invalidatePersonQueries(qc, personId);
    } catch (e) {
      setError((e as Error).message || 'Approval failed');
    } finally {
      setApproving(false);
    }
  };

  if (isLoading || !person || gallery.isLoading) {
    return (
      <Box data-testid="tab-content-gallery">
        <Skeleton variant="text" width={160} height={32} />
        <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(160px, 1fr))', gap: 2, mt: 2 }}>
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} variant="rectangular" sx={{ aspectRatio: '1', height: 'auto', borderRadius: 'var(--radius-md)' }} />
          ))}
        </Box>
      </Box>
    );
  }
  if (gallery.isError) return <ProblemDetailsDisplay error={gallery.error} />;

  const total = (data?.items.length ?? 0) + (data?.legacy_portrait ? 1 : 0);
  const facts = person.conclusions ?? [];

  return (
    <Box data-testid="tab-content-gallery">
      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 2, flexWrap: 'wrap', mb: 1.5 }}>
        <SectionHeading flush meta={`${total} item${total === 1 ? '' : 's'}`}>
          Gallery
        </SectionHeading>
        <Can cap="write">
        <Button variant="outlined" startIcon={<Icon name="upload" />} onClick={() => setUploading(true)} data-testid="gallery-upload">
          Upload
        </Button>
        </Can>
      </Box>

      <Stack direction="row" sx={{ gap: 1, flexWrap: 'wrap', mb: 2 }} role="group" aria-label="Filter">
        {FILTERS.map((f) => (
          <Chip
            key={f.id}
            label={f.label}
            size="small"
            clickable
            onClick={() => setFilter(f.id)}
            variant={filter === f.id ? 'filled' : 'outlined'}
            aria-pressed={filter === f.id}
            sx={filter === f.id ? { backgroundColor: 'var(--primary-95)', color: 'var(--primary-30)' } : {}}
          />
        ))}
      </Stack>

      {pending.length > 0 && (
        <Alert
          severity="info"
          data-testid="gallery-pending"
          sx={{ mb: 2 }}
          action={
            <Stack direction="row" sx={{ gap: 1 }}>
              <Button size="small" component={RouterLink} to="/review-queue">
                Review queue
              </Button>
              <Can cap="approve">
                <Button size="small" variant="contained" onClick={approveAll} disabled={approving}>
                  {approving ? 'Approving…' : 'Approve'}
                </Button>
              </Can>
            </Stack>
          }
        >
          {pending.length} change{pending.length === 1 ? '' : 's'} waiting for approval.
        </Alert>
      )}
      {error && (
        <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError(null)}>
          {error}
        </Alert>
      )}

      {items.length === 0 && !data?.legacy_portrait ? (
        <Typography variant="body2" color="text.secondary" sx={{ mb: 3 }}>
          {filter === 'all' ? 'No pictures or documents for this person yet.' : 'Nothing matches this filter.'}
        </Typography>
      ) : (
        <Grid>
          {data?.legacy_portrait && filter !== 'documents' && filter !== 'on-facts' && (
            <Box component="a" href={getAttachmentUrl(data.legacy_portrait.local_path)} target="_blank" rel="noopener noreferrer" sx={{ textDecoration: 'none', color: 'inherit' }}>
              <Tile title="Profile photo" kind="img" localPath={data.legacy_portrait.local_path} portrait facts={0} />
            </Box>
          )}
          {items.map((i) => (
            <ButtonBase key={i.attachment_id} onClick={() => setViewing(i.attachment_id)} sx={{ display: 'block', textAlign: 'left' }} data-testid={`gallery-item-${i.attachment_id}`}>
              <Tile
                attachmentId={i.attachment_id}
                title={i.caption ?? i.original_filename ?? i.attachment_id}
                kind={i.kind}
                {...(i.local_path ? { localPath: i.local_path } : {})}
                {...(i.sha256 ? { sha256: i.sha256 } : {})}
                {...(i.page_count ? { pages: i.page_count } : {})}
                portrait={i.is_portrait}
                facts={i.facts.length}
              />
            </ButtonBase>
          ))}
        </Grid>
      )}

      {/* Epic 24 — album photos the person is tagged in. */}
      {personId && <PersonPhotos personId={personId} />}

      {sourceGroups.length > 0 && (
        <Box component="section" sx={{ mt: 4 }} aria-labelledby="gallery-sources-heading">
          <SectionHeading id="gallery-sources-heading" component="h3" meta="scans of the sources that back this person (see the Evidence tab)">
            From sources
          </SectionHeading>
          {/* One grid, each tile titled with its source (most sources have a
              single scan, so per-source rows wasted the page). */}
          <Grid>
            {sourceGroups.flatMap((g) =>
              g.items.map((i, n) => (
                <ButtonBase
                  key={`${g.source_id}:${i.attachment_id}`}
                  onClick={() => setViewing(i.attachment_id)}
                  sx={{ display: 'block', textAlign: 'left' }}
                  data-testid={`gallery-source-item-${i.attachment_id}`}
                  title={g.title ?? g.source_id}
                >
                  <Tile
                    attachmentId={i.attachment_id}
                    title={(g.title ?? g.source_id) + (g.items.length > 1 ? ` (${n + 1}/${g.items.length})` : '')}
                    kind={i.kind}
                    {...(i.local_path ? { localPath: i.local_path } : {})}
                    {...(i.sha256 ? { sha256: i.sha256 } : {})}
                    {...(i.page_count ? { pages: i.page_count } : {})}
                    portrait={false}
                    facts={i.facts.length}
                  />
                </ButtonBase>
              )),
            )}
          </Grid>
        </Box>
      )}

      <MediaViewerDialog
        ids={viewerIds}
        current={viewing}
        onNavigate={setViewing}
        onClose={() => setViewing(null)}
        titleFor={(id) => byId.get(id)?.item.caption}
        side={(id) => {
          const entry = byId.get(id);
          if (!entry) return null;
          return (
            <ItemPanel
              key={id}
              item={entry.item}
              source={entry.source}
              personId={person.id}
              facts={facts}
              onStage={run}
              onRemoved={() => setViewing(null)}
            />
          );
        }}
      />

      {uploading && (
        <GalleryUploadModal
          personId={person.id}
          facts={facts}
          onClose={() => setUploading(false)}
          onStaged={(ids) => {
            ids.forEach(track);
            setUploading(false);
          }}
        />
      )}
    </Box>
  );
}

function Grid({ children }: { children: React.ReactNode }) {
  return (
    <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(160px, 1fr))', gap: 2 }}>{children}</Box>
  );
}

function Tile({
  attachmentId,
  title,
  kind,
  localPath,
  sha256,
  pages,
  portrait,
  facts,
}: {
  attachmentId?: string;
  title: string;
  kind: string;
  localPath?: string;
  /** Story 26.4b — shows "waiting to upload" while the blob is in the outbox. */
  sha256?: string;
  pages?: number;
  portrait: boolean;
  facts: number;
}) {
  const k = (kind in ICON_FOR_KIND ? kind : 'bin') as AttachmentKind;
  // PDFs show a server-rendered picture of page 1; if that fails (unreadable
  // PDF, server error) fall back to the icon.
  const [thumbFailed, setThumbFailed] = useState(false);
  const showPdfThumb = kind === 'doc' && attachmentId !== undefined && !thumbFailed;
  // Story 26.4b: records by id (blob records have no path); only the legacy profile photo by path.
  // An image that can't load (store offline, not cached) falls back to the icon.
  const [imgFailed, setImgFailed] = useState(false);
  const imageUrl = imgFailed ? null : attachmentFileUrl({ attachment_id: attachmentId, legacy_path: localPath });
  return (
    <Box
      sx={{
        borderRadius: 'var(--radius-md)',
        border: '1px solid var(--border-1)',
        backgroundColor: 'var(--neutral-99)',
        overflow: 'hidden',
        transition: 'box-shadow 150ms',
        '&:hover': { boxShadow: 'var(--elev-2)' },
      }}
    >
      <Box sx={{ position: 'relative', aspectRatio: '1', backgroundColor: 'var(--neutral-94)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <UploadPendingBadge sha256={sha256} overlay />
        {kind === 'img' && attachmentId !== undefined && !imgFailed ? (
          // Story 26.5: the 320 px thumbnail, then the full image, then the icon.
          <AttachmentThumb
            attachmentId={attachmentId}
            alt=""
            fallback={<Icon name="broken_image" />}
            sx={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
          />
        ) : kind === 'img' && imageUrl ? (
          <Box component="img" src={imageUrl} alt="" loading="lazy" onError={() => setImgFailed(true)} sx={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
        ) : showPdfThumb ? (
          <>
            <Box
              component="img"
              src={getAttachmentThumbnailUrl(attachmentId)}
              alt=""
              loading="lazy"
              onError={() => setThumbFailed(true)}
              data-testid="gallery-pdf-thumb"
              sx={{ width: '100%', height: '100%', objectFit: 'cover', objectPosition: 'top', display: 'block', backgroundColor: '#fff' }}
            />
            <Box
              sx={{ position: 'absolute', bottom: 6, right: 6, px: 0.75, py: 0.25, borderRadius: 999, backgroundColor: 'var(--neutral-10)', color: 'var(--neutral-99)', fontSize: 'var(--text-label)' }}
            >
              {KIND_LABEL[k]}
              {pages ? ` · ${pages} p.` : ''}
            </Box>
          </>
        ) : (
          <Stack sx={{ alignItems: 'center', gap: 0.5, color: 'var(--fg-3)', '& .material-symbols-rounded': { fontSize: 36 } }}>
            <Icon name={ICON_FOR_KIND[k]} aria-hidden />
            <Typography variant="caption">
              {KIND_LABEL[k]}
              {pages ? ` · ${pages} p.` : ''}
            </Typography>
          </Stack>
        )}
        {portrait && (
          <Box sx={{ position: 'absolute', top: 6, left: 6, px: 0.75, py: 0.25, borderRadius: 999, backgroundColor: 'var(--secondary-60)', color: 'var(--secondary-10)', fontSize: 'var(--text-label)' }}>
            Profile photo
          </Box>
        )}
      </Box>
      <Box sx={{ p: 1 }}>
        <Typography variant="body2" sx={{ display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden', overflowWrap: 'anywhere', lineHeight: 1.35 }}>
          {title}
        </Typography>
        {facts > 0 && (
          <Typography variant="caption" sx={{ color: 'var(--accent)' }} data-testid="gallery-on-facts">
            On {facts} fact{facts === 1 ? '' : 's'}
          </Typography>
        )}
      </Box>
    </Box>
  );
}

function ItemPanel({
  item,
  source,
  personId,
  facts,
  onStage,
  onRemoved,
}: {
  item: GalleryItem;
  source: { id: string; title: string | null } | undefined;
  personId: string;
  facts: readonly Conclusion[];
  onStage: (fn: () => Promise<{ data: { request_id?: string } }>) => Promise<void>;
  onRemoved: () => void;
}) {
  const [caption, setCaption] = useState(item.caption ?? '');
  const [factId, setFactId] = useState('');
  const [confirmRemove, setConfirmRemove] = useState(false);
  const canWrite = useCan('write');
  const linkable = facts.filter((c) => !(c.attachment_ids ?? []).includes(item.attachment_id));
  const details = [
    KIND_LABEL[(item.kind in KIND_LABEL ? item.kind : 'bin') as AttachmentKind],
    item.width_px && item.height_px ? `${item.width_px}×${item.height_px}` : null,
    item.page_count ? `${item.page_count} pages` : null,
    item.size_bytes ? `${Math.max(1, Math.round(item.size_bytes / 1024))} KB` : null,
  ].filter(Boolean);

  return (
    <Stack spacing={2} data-testid="gallery-item-panel">
      <Box>
        <Typography variant="caption" sx={{ color: 'var(--fg-3)' }}>
          {details.join(' · ')}
        </Typography>
        {item.original_filename && (
          <Typography variant="caption" component="div" sx={{ color: 'var(--fg-3)', overflowWrap: 'anywhere' }}>
            {item.original_filename}
          </Typography>
        )}
      </Box>

      {source && (
        <Typography variant="body2">
          From source: <EntityLink id={source.id} displayName={source.title} />
        </Typography>
      )}

      {item.facts.length > 0 && (
        <Box>
          <Typography variant="caption" sx={{ color: 'var(--fg-3)' }}>
            On facts
          </Typography>
          {item.facts.map((f) => (
            <Typography key={f.conclusion_id} variant="body2">
              <Box component={RouterLink} to={`/people/${personId}?tab=facts`} sx={{ color: 'var(--accent)', textDecoration: 'none', '&:hover': { textDecoration: 'underline' } }}>
                {factLabel({ id: f.conclusion_id, fact: f.fact, value: f.title ? { title: f.title } : {}, surety: 'medium' })}
              </Box>
              {f.date ? ` · ${formatDateText(f.date)}` : ''}
            </Typography>
          ))}
        </Box>
      )}

      {item.on_person && !canWrite && item.caption && (
        <Typography variant="body2" data-testid="gallery-caption-readonly">
          {item.caption}
        </Typography>
      )}

      {item.on_person && canWrite && (
        <Stack spacing={1}>
          <TextField
            size="small"
            label="Caption"
            value={caption}
            onChange={(e) => setCaption(e.target.value)}
            multiline
            maxRows={4}
            slotProps={{ htmlInput: { maxLength: 500 } }}
          />
          <Button
            size="small"
            variant="outlined"
            disabled={caption.trim() === (item.caption ?? '')}
            onClick={() =>
              onStage(() =>
                updatePersonAttachments({ person_id: personId, edits: [{ attachment_id: item.attachment_id, caption: caption.trim() || null }] }, newRequestId()),
              )
            }
          >
            Save caption
          </Button>
        </Stack>
      )}

      {canWrite && linkable.length > 0 && (
        <Stack spacing={1}>
          <TextField select size="small" label="Link to a fact" value={factId} onChange={(e) => setFactId(e.target.value)}>
            {linkable.map((c) => (
              <MenuItem key={c.id} value={c.id}>
                {factLabel(c)}
                {typeof c.value === 'object' && c.value && 'date' in c.value ? ` · ${String((c.value as Record<string, unknown>).date)}` : ''}
              </MenuItem>
            ))}
          </TextField>
          <Button
            size="small"
            variant="outlined"
            disabled={!factId}
            onClick={() => {
              const c = facts.find((x) => x.id === factId);
              if (!c) return;
              void onStage(() =>
                updateConclusion(
                  { entity_id: personId, conclusion_id: c.id, attachment_ids: [...(c.attachment_ids ?? []), item.attachment_id] },
                  newRequestId(),
                ),
              );
              setFactId('');
            }}
          >
            Link
          </Button>
        </Stack>
      )}

      {item.on_person && canWrite && item.kind === 'img' && !item.is_portrait && (item.storage === 'blob' || !item.local_path ? (
        // Story 26.4b — a blob image becomes the profile photo by role (it has no
        // file under attachments/img/ for the filename-based portrait). The
        // server demotes any other portrait entry and clears an older filename
        // portrait in the same change (owner decision, 26.4b review).
        <Button
          size="small"
          variant="outlined"
          startIcon={<Icon name="account_circle" />}
          onClick={() => onStage(() => updatePersonAttachments({ person_id: personId, edits: [{ attachment_id: item.attachment_id, role: 'portrait' }] }, newRequestId()))}
        >
          Use as profile photo
        </Button>
      ) : (
        <Button
          size="small"
          variant="outlined"
          startIcon={<Icon name="account_circle" />}
          onClick={() => onStage(() => attachPortraitToPerson({ person_id: personId, attachment_id: basename(item.local_path!) }, newRequestId()) as Promise<{ data: { request_id?: string } }>)}
        >
          Use as profile photo
        </Button>
      ))}

      {item.on_person && canWrite &&
        (confirmRemove ? (
          <Alert
            severity="warning"
            action={
              <Button
                size="small"
                color="inherit"
                onClick={() => {
                  void onStage(() => updatePersonAttachments({ person_id: personId, edits: [{ attachment_id: item.attachment_id, remove: true }] }, newRequestId()));
                  onRemoved();
                }}
              >
                Remove
              </Button>
            }
          >
            Remove from this person's gallery? The file stays in the archive{item.facts.length ? ' and on its facts' : ''}.
          </Alert>
        ) : (
          <Button size="small" color="inherit" startIcon={<Icon name="link_off" />} onClick={() => setConfirmRemove(true)} sx={{ color: 'var(--fg-2)', alignSelf: 'flex-start' }}>
            Remove from person
          </Button>
        ))}
    </Stack>
  );
}
