import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Box,
  Button,
  Chip,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  IconButton,
  Stack,
  Tooltip,
  Typography,
} from '@mui/material';
import { AppDialog } from '../../ui/AppDialog';
import { EntityLink, Icon, ProvenanceBadge } from '../../ui';
import { formatPreciseDate } from '../../ui/format-precise-date';
import { getAttachmentUrl, getSourceById } from '../../api/entities';
import type {
  AcquisitionRecord,
  CustodyChainEntry,
  CustodyChainKind,
  DateValue,
} from '../person/types';
import { CustodyChainEditor } from './CustodyChainEditor';
import { Can } from '../../auth/Can';
import { hrefWithBranch } from '../../branch/branch-store';

/**
 * Thumbnail rendered for a `photos[]` Source ID. Looks up the Source's
 * `image_local_path` and renders a small inline `<img>`. The whole strip is
 * a row of these; click navigates to the Source page via `<EntityLink>`.
 * Sources without an image-local-path fall back to a labeled chip.
 */
function PhotoThumbnail({ sourceId }: { readonly sourceId: string }) {
  const query = useQuery({
    queryKey: ['source', 'detail', sourceId],
    queryFn: async () => (await getSourceById(sourceId)).data,
    staleTime: 60_000,
  });
  const imagePath = query.data?.frontmatter.image_local_path?.trim();
  if (!imagePath) {
    // No image yet — keep the link discoverable.
    return (
      <Box sx={{ display: 'inline-block', mr: 1 }}>
        <EntityLink id={sourceId} displayName={null} />
      </Box>
    );
  }
  return (
    <Tooltip title={`Open Source ${sourceId}`}>
      <Box
        component="a"
        href={hrefWithBranch(`/sources/${sourceId}`)}
        sx={{
          display: 'inline-block',
          width: 56,
          height: 56,
          mr: 1,
          mb: 1,
          borderRadius: 0.5,
          overflow: 'hidden',
          border: '1px solid',
          borderColor: 'divider',
          verticalAlign: 'middle',
        }}
      >
        <img
          src={getAttachmentUrl(imagePath)}
          alt={`Photo from ${sourceId}`}
          style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
        />
      </Box>
    </Tooltip>
  );
}

/**
 * Story 4.2 — read-side timeline for `custody_chain[]`. Sorts entries by
 * `from` (open-ended sorts to the start), with `kind`'s natural order as
 * tiebreaker. Hosts the `<CustodyChainEditor>` dialog for add/edit and a
 * confirm dialog for delete.
 *
 * The component is "controlled-ish" — it owns the dialog state but never
 * mutates the chain. All changes are reported up via `onChainChange` and
 * the parent stages the write.
 */

export interface CustodyChainTimelineProps {
  readonly chain: CustodyChainEntry[];
  readonly onChainChange: (nextChain: CustodyChainEntry[]) => void;
  readonly disabled?: boolean;
  /**
   * Story 4.3 AC4 — acquisition records on the same artifact. Used to render
   * a "N acquisition record(s) →" badge on each chain entry that has linked
   * records, providing bidirectional discoverability between the chain
   * timeline and the records list below it. Defaults to empty.
   */
  readonly acquisitionRecords?: readonly AcquisitionRecord[];
}

const KIND_ORDER: Record<CustodyChainKind, number> = {
  'made-by': 0,
  'owned-by': 1,
  'inherited-by': 2,
  'currently-held-by': 3,
  'loaned-to': 4,
  'sold-to': 5,
  'donated-to': 6,
  lost: 7,
};

const KIND_LABEL: Record<CustodyChainKind, string> = {
  'made-by': 'Made by',
  'owned-by': 'Owned by',
  'inherited-by': 'Inherited by',
  'currently-held-by': 'Currently held by',
  'loaned-to': 'Loaned to',
  lost: 'Lost',
  'sold-to': 'Sold to',
  'donated-to': 'Donated to',
};

// Material Symbols Rounded glyph per relation kind. Story 4.2 AC2 mandates
// the four primary glyphs (precision_manufacturing / person / family_restroom
// / home); the other four are sensible matches chosen for the extended
// 8-value kind enum amended into AC2 on 2026-05-12.
const KIND_GLYPH: Record<CustodyChainKind, string> = {
  'made-by': 'precision_manufacturing',
  'owned-by': 'person',
  'inherited-by': 'family_restroom',
  'currently-held-by': 'home',
  'loaned-to': 'handshake',
  lost: 'help',
  'sold-to': 'sell',
  'donated-to': 'volunteer_activism',
};

function sortKey(e: CustodyChainEntry): string {
  // Open-ended `from` sorts to the start (empty string < any date string).
  const f = (e.from as DateValue | undefined);
  if (!f) return `0::${KIND_ORDER[e.kind]}::${e.id}`;
  // Use precision-appropriate string; for YYYY/YYYY-MM/YYYY-MM-DD lex order works.
  const v =
    f.precision === 'between' ? f.from : (f as { value: string }).value;
  return `1::${v}::${KIND_ORDER[e.kind]}::${e.id}`;
}

export function CustodyChainTimeline({
  chain,
  onChainChange,
  disabled = false,
  acquisitionRecords = [],
}: CustodyChainTimelineProps) {
  const [editing, setEditing] = useState<CustodyChainEntry | null>(null);
  const [adding, setAdding] = useState(false);
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);

  // De-duplicate by id before sort/render — server validates uniqueness
  // within one patch but not across patches; defensive guard against stale
  // state or future race conditions.
  const sorted = useMemo(() => {
    const seen = new Map<string, CustodyChainEntry>();
    for (const e of chain) if (!seen.has(e.id)) seen.set(e.id, e);
    return [...seen.values()].sort((a, b) => sortKey(a).localeCompare(sortKey(b)));
  }, [chain]);

  // Index of REL-id → ACQ records that link to it. Used to render the
  // adjacency badge on each chain entry (AC4 in Story 4.3).
  const recordsByLink = useMemo(() => {
    const m = new Map<string, AcquisitionRecord[]>();
    for (const r of acquisitionRecords) {
      if (!r.custody_chain_link) continue;
      const bucket = m.get(r.custody_chain_link);
      if (bucket) bucket.push(r);
      else m.set(r.custody_chain_link, [r]);
    }
    return m;
  }, [acquisitionRecords]);

  function openAdd(): void {
    setEditing(null);
    setAdding(true);
  }
  function openEdit(e: CustodyChainEntry): void {
    setAdding(false);
    setEditing(e);
  }

  function handleSubmit(entry: CustodyChainEntry): void {
    if (editing) {
      onChainChange(chain.map((e) => (e.id === entry.id ? entry : e)));
    } else {
      onChainChange([...chain, entry]);
    }
    setAdding(false);
    setEditing(null);
  }

  function handleConfirmDelete(): void {
    if (!pendingDeleteId) return;
    onChainChange(chain.filter((e) => e.id !== pendingDeleteId));
    setPendingDeleteId(null);
  }

  if (chain.length === 0) {
    return (
      <Box>
        <Box
          sx={{
            py: 3,
            px: 2,
            border: '1px dashed',
            borderColor: 'divider',
            borderRadius: 1,
            textAlign: 'center',
          }}
        >
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
            No custody chain recorded yet. Use &quot;Add custody link&quot; to record who made,
            owned, inherited, or currently holds this artifact.
          </Typography>
          <Can cap="write">
            <Button
              variant="contained"
              startIcon={<Icon name="add" />}
              onClick={openAdd}
              disabled={disabled}
            >
              Add custody link
            </Button>
          </Can>
        </Box>
        <CustodyChainEditor
          open={adding}
          onCancel={() => setAdding(false)}
          onSubmit={handleSubmit}
          isSaving={disabled}
        />
      </Box>
    );
  }

  return (
    <Box>
      <Stack spacing={1.5}>
        {sorted.map((e) => (
          <Box
            key={e.id}
            sx={{
              p: 2,
              border: '1px solid',
              borderColor: 'divider',
              borderRadius: 1,
              backgroundColor: 'var(--elev-1, transparent)',
            }}
          >
            <Stack
              direction="row"
              spacing={1}
              sx={{ alignItems: 'center', mb: 1, flexWrap: 'wrap' }}
            >
              <Chip
                icon={
                  <Icon
                    name={KIND_GLYPH[e.kind]}
                    aria-hidden
                    style={{ fontSize: 16, marginLeft: 4 }}
                  />
                }
                label={KIND_LABEL[e.kind]}
                size="small"
                color="primary"
                variant="outlined"
              />
              {e.person_id ? (
                <EntityLink id={e.person_id} displayName={null} showId />
              ) : e.person_name_freeform ? (
                <Typography variant="body2" sx={{ fontStyle: 'italic' }}>
                  {e.person_name_freeform}
                </Typography>
              ) : (
                <Typography variant="body2" color="text.secondary">
                  (unknown custodian)
                </Typography>
              )}
              <Box sx={{ flexGrow: 1 }} />
              <Tooltip title={`Added ${e.created}`}>
                <Box component="span">
                  <ProvenanceBadge by={e.created_by} />
                </Box>
              </Tooltip>
              <Can cap="write">
                <IconButton
                  size="small"
                  aria-label={`edit custody-chain entry ${e.id}`}
                  onClick={() => openEdit(e)}
                  disabled={disabled}
                >
                  <Icon name="edit" style={{ fontSize: 20 }} />
                </IconButton>
              </Can>
              <Can cap="write">
                <IconButton
                  size="small"
                  aria-label={`remove custody-chain entry ${e.id}`}
                  onClick={() => setPendingDeleteId(e.id)}
                  disabled={disabled}
                >
                  <Icon name="delete" style={{ fontSize: 20 }} />
                </IconButton>
              </Can>
            </Stack>
            <Typography variant="body2" color="text.secondary">
              {e.from ? formatPreciseDate(e.from as DateValue) : '(no start date)'}
              {' – '}
              {e.kind === 'currently-held-by'
                ? 'present'
                : e.to
                  ? formatPreciseDate(e.to as DateValue)
                  : '(open)'}
              {' · '}
              <Box component="span" sx={{ textTransform: 'capitalize' }}>
                {e.surety} surety
              </Box>
            </Typography>
            {(e.evidence_refs?.length ?? 0) > 0 && (
              <Box sx={{ mt: 0.5 }}>
                <Typography
                  variant="caption"
                  color="text.secondary"
                  component="span"
                  sx={{ mr: 0.5 }}
                >
                  Evidence:
                </Typography>
                {e.evidence_refs!.map((ref, i) => {
                  // Composite ref format: `S-<ULID>#EV-<ULID>`. Split so we
                  // can render the Source half as a routable EntityLink and
                  // carry the EV anchor through to the URL — the Source page
                  // can scroll to the row when it supports anchors.
                  const hashIdx = ref.indexOf('#');
                  const sourceId = hashIdx >= 0 ? ref.slice(0, hashIdx) : ref;
                  const evAnchor = hashIdx >= 0 ? ref.slice(hashIdx + 1) : undefined;
                  return (
                    <Box key={ref} component="span" sx={{ mr: 1 }}>
                      <EntityLink
                        id={sourceId}
                        anchor={evAnchor}
                        displayName={evAnchor ?? sourceId}
                      />
                      {i < e.evidence_refs!.length - 1 ? ',' : ''}
                    </Box>
                  );
                })}
              </Box>
            )}
            {(e.photos?.length ?? 0) > 0 && (
              <Box sx={{ mt: 1, display: 'flex', flexWrap: 'wrap' }}>
                {e.photos!.map((sid) => (
                  <PhotoThumbnail key={sid} sourceId={sid} />
                ))}
              </Box>
            )}
            {(() => {
              const linked = recordsByLink.get(e.id) ?? [];
              if (linked.length === 0) return null;
              const firstId = linked[0]!.id;
              const label =
                linked.length === 1
                  ? '1 acquisition record →'
                  : `${linked.length} acquisition records →`;
              return (
                <Box sx={{ mt: 1 }}>
                  <Typography
                    component="a"
                    href={`#${firstId}`}
                    variant="caption"
                    sx={{
                      color: 'primary.main',
                      textDecoration: 'underline',
                      cursor: 'pointer',
                    }}
                    aria-label={`Jump to ${label.replace(' →', '')} below`}
                  >
                    {label}
                  </Typography>
                </Box>
              );
            })()}
          </Box>
        ))}
      </Stack>

      <Box sx={{ mt: 2 }}>
        <Can cap="write">
          <Button
            startIcon={<Icon name="add" />}
            onClick={() => setAdding(true)}
            disabled={disabled}
          >
            Add custody link
          </Button>
        </Can>
      </Box>

      <CustodyChainEditor
        open={adding || editing !== null}
        initialEntry={editing ?? undefined}
        onCancel={() => {
          setAdding(false);
          setEditing(null);
        }}
        onSubmit={handleSubmit}
        isSaving={disabled}
      />

      <AppDialog open={pendingDeleteId !== null} onClose={() => setPendingDeleteId(null)}>
        <DialogTitle>Remove this custody-chain entry?</DialogTitle>
        <DialogContent>
          <DialogContentText>
            It will no longer appear on the timeline but the Persons and Sources it
            references remain unchanged.
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setPendingDeleteId(null)}>Cancel</Button>
          <Button color="error" variant="contained" onClick={handleConfirmDelete}>
            Remove from chain
          </Button>
        </DialogActions>
      </AppDialog>
    </Box>
  );
}
