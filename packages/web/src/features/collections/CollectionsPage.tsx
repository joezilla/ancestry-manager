import {
  Alert,
  Box,
  Breadcrumbs,
  Button,
  ButtonBase,
  Chip,
  FormControlLabel,
  IconButton,
  MenuItem,
  Skeleton,
  Stack,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams} from 'react-router';
import { ConfirmDeleteDialog, EntityLink, Icon, Markdown, ProblemDetailsDisplay } from '../../ui';
import {
  ROLE_LABEL,
  SOURCE_ROLES,
  createCollection,
  deleteCollection,
  getCollection,
  listCollections,
  updateCollection,
  updateCollectionItems,
  type CollectionDetail,
  type CollectionFilter,
  type CollectionNode,
  type CollectionSource,
  type SourceRole,
} from '../../api/collections';
import { CollectionDialog } from './CollectionDialog';
import { AddSourcesDialog } from './AddSourcesDialog';
import { Can } from '../../auth/Can';
import { useUrlParams } from '../../ui/useUrlState';

/**
 * Collections: titled sets of sources (e.g. a family's letters), nested. The
 * open collection lists its sources by document date (the date the document
 * was written, not when it was added), filtered by person and year. Adding or
 * removing a source never changes the source. Your own edits apply at once.
 */

export const collectionKeys = {
  all: ['collections'] as const,
  one: (id: string, f: CollectionFilter) => ['collections', id, f] as const,
};

export function childrenOf(list: CollectionNode[]): Map<string | null, CollectionNode[]> {
  const ids = new Set(list.map((c) => c.id));
  const m = new Map<string | null, CollectionNode[]>();
  for (const c of list) {
    const parent = c.parent_id && ids.has(c.parent_id) ? c.parent_id : null;
    if (!m.has(parent)) m.set(parent, []);
    m.get(parent)!.push(c);
  }
  for (const l of m.values()) l.sort((a, b) => a.title.localeCompare(b.title));
  return m;
}

/** A collection and everything below it (it cannot move into any of them). */
function descendants(kids: Map<string | null, CollectionNode[]>, id: string): Set<string> {
  const out = new Set([id]);
  const stack = [id];
  while (stack.length) {
    for (const c of kids.get(stack.pop()!) ?? []) {
      if (out.has(c.id)) continue;
      out.add(c.id);
      stack.push(c.id);
    }
  }
  return out;
}

export function CollectionsPage() {
  const { collectionId } = useParams();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const tree = useQuery({ queryKey: collectionKeys.all, queryFn: ({ signal }) => listCollections({ signal }) });
  const [creating, setCreating] = useState<{ parent: string | null } | null>(null);
  const list = tree.data?.data.collections ?? [];
  const refresh = () => qc.invalidateQueries({ queryKey: ['collections'] });

  return (
    <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: '260px minmax(0, 1fr)' }, gap: 4, maxWidth: 1400, mx: 'auto', px: { xs: 2, md: 4 }, py: 3 }} data-testid="collections-page">
      <Box>{tree.isLoading ? <Skeleton variant="rectangular" height={240} /> : <CollectionTree list={list} selected={collectionId ?? null} onNew={() => setCreating({ parent: null })} />}</Box>
      <Box sx={{ minWidth: 0 }}>
        {tree.isError ? (
          <ProblemDetailsDisplay error={tree.error} />
        ) : collectionId ? (
          <CollectionView key={collectionId} collectionId={collectionId} all={list} onNewSub={() => setCreating({ parent: collectionId })} />
        ) : (
          <AllCollections list={list} loading={tree.isLoading} onNew={() => setCreating({ parent: null })} />
        )}
      </Box>
      {creating && (
        <CollectionDialog
          heading={creating.parent ? 'New sub-collection' : 'New collection'}
          submitLabel="Create collection"
          onClose={() => setCreating(null)}
          onSubmit={async (v) => {
            const res = await createCollection({ title: v.title, ...(creating.parent ? { parent_id: creating.parent } : {}), ...(v.description.trim() ? { description: v.description } : {}) });
            if (res.data.status === 'exists') throw new Error(`A collection titled “${v.title}” already exists here.`);
            await refresh();
            if (res.data.collection_id) navigate(`/collections/${res.data.collection_id}`);
          }}
        />
      )}
    </Box>
  );
}

/**
 * The collection tree in the left column. Rootline 2.0: same look as the album
 * tree (AlbumTree) so Sources → Collections and Albums read as one design:
 * "All collections", nested rows with expand/collapse, folder icons, counts,
 * and "New collection" at the bottom.
 */
function CollectionTree({ list, selected, onNew }: { list: CollectionNode[]; selected: string | null; onNew: () => void }) {
  const kids = useMemo(() => childrenOf(list), [list]);
  // Parents of the selected collection stay open.
  const ancestors = useMemo(() => {
    const parent = new Map(list.map((c) => [c.id, c.parent_id]));
    const out = new Set<string>();
    let cur = selected ? parent.get(selected) : null;
    for (let g = 0; cur && g < 100; g++) {
      out.add(cur);
      cur = parent.get(cur) ?? null;
    }
    return out;
  }, [list, selected]);
  const [open, setOpen] = useState<Set<string>>(new Set());

  const renderLevel = (parent: string | null, depth: number): React.ReactNode =>
    (kids.get(parent) ?? []).map((c) => {
      const hasKids = (kids.get(c.id) ?? []).length > 0;
      const isOpen = open.has(c.id) || ancestors.has(c.id);
      const isSel = c.id === selected;
      return (
        <Box key={c.id} role="treeitem" aria-expanded={hasKids ? isOpen : undefined} aria-selected={isSel}>
          <Box
            sx={{
              display: 'flex',
              alignItems: 'center',
              gap: 0.5,
              pl: 0.5 + depth * 1.75,
              pr: 1,
              height: 34,
              borderRadius: 'var(--radius-md)',
              backgroundColor: isSel ? 'var(--primary-95)' : 'transparent',
              '&:hover': { backgroundColor: isSel ? 'var(--primary-95)' : 'var(--neutral-96)' },
            }}
          >
            {hasKids ? (
              <IconButton
                size="small"
                aria-label={isOpen ? `Collapse ${c.title}` : `Expand ${c.title}`}
                onClick={() =>
                  setOpen((s) => {
                    const n = new Set(s);
                    if (n.has(c.id)) n.delete(c.id);
                    else n.add(c.id);
                    return n;
                  })
                }
                sx={{ p: 0.25 }}
              >
                <Icon name={isOpen ? 'expand_more' : 'chevron_right'} style={{ fontSize: 18 }} />
              </IconButton>
            ) : (
              <Box sx={{ width: 26 }} />
            )}
            <ButtonBase
              component={Link}
              to={`/collections/${c.id}`}
              aria-current={isSel ? 'page' : undefined}
              sx={{ flex: 1, minWidth: 0, justifyContent: 'flex-start', gap: 1, height: '100%', borderRadius: 1 }}
            >
              <Icon name={isSel ? 'folder_open' : 'folder'} style={{ fontSize: 18, color: isSel ? 'var(--primary-40)' : 'var(--fg-3)' }} />
              <Typography variant="body2" noWrap sx={{ flex: 1, textAlign: 'left', fontWeight: isSel ? 600 : 400, color: isSel ? 'var(--primary-30)' : 'var(--fg-1)' }}>
                {c.title}
              </Typography>
              <Typography variant="caption" sx={{ color: 'var(--fg-3)' }}>
                {c.source_count || ''}
              </Typography>
            </ButtonBase>
          </Box>
          {hasKids && isOpen && <Box role="group">{renderLevel(c.id, depth + 1)}</Box>}
        </Box>
      );
    });

  return (
    <Box component="nav" aria-label="Collections" sx={{ position: { md: 'sticky' }, top: 16 }}>
      <ButtonBase
        component={Link}
        to="/collections"
        aria-current={selected === null ? 'page' : undefined}
        sx={{
          width: '100%',
          justifyContent: 'flex-start',
          gap: 1,
          px: 1,
          height: 36,
          borderRadius: 'var(--radius-md)',
          backgroundColor: selected === null ? 'var(--primary-95)' : 'transparent',
        }}
      >
        <Icon name="collections_bookmark" style={{ fontSize: 18, color: 'var(--fg-2)' }} />
        <Typography variant="body2" sx={{ fontWeight: 600 }}>
          All collections
        </Typography>
      </ButtonBase>
      <Box role="tree" aria-label="Collection tree" sx={{ mt: 0.5 }}>
        {renderLevel(null, 0)}
      </Box>
      <Can cap="write">
        <ButtonBase
          onClick={onNew}
          data-testid="collection-new"
          sx={{ mt: 1, width: '100%', justifyContent: 'flex-start', gap: 1, px: 1, height: 34, borderRadius: 'var(--radius-md)', color: 'var(--primary-40)' }}
        >
          <Icon name="add" style={{ fontSize: 18 }} />
          <Typography variant="body2">New collection</Typography>
        </ButtonBase>
      </Can>
    </Box>
  );
}

function AllCollections({ list, loading, onNew }: { list: CollectionNode[]; loading: boolean; onNew: () => void }) {
  const top = childrenOf(list).get(null) ?? [];
  return (
    <Box>
      <Box sx={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: 2, mb: 3, flexWrap: 'wrap' }}>
        <Box>
          <Typography component="h1" sx={{ fontFamily: 'var(--font-display)', fontSize: 'var(--text-headline)', lineHeight: 1.15 }}>
            Collections
          </Typography>
          <Typography variant="body2" sx={{ color: 'var(--fg-2)', mt: 0.5 }}>
            Sets of sources, such as a family’s letters, listed by the date of each document.
          </Typography>
        </Box>
        <Can cap="write">
          <Button variant="contained" startIcon={<Icon name="add" />} onClick={onNew}>
            New collection
          </Button>
        </Can>
      </Box>
      {!loading && top.length === 0 ? (
        <Typography variant="body2" sx={{ color: 'var(--fg-3)' }}>
          No collections yet.
        </Typography>
      ) : (
        <CollectionCards list={top} />
      )}
    </Box>
  );
}

function CollectionCards({ list }: { list: CollectionNode[] }) {
  return (
    <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 2 }}>
      {list.map((c) => (
        <ButtonBase
          key={c.id}
          component={Link}
          to={`/collections/${c.id}`}
          data-testid={`collection-card-${c.id}`}
          sx={{ display: 'block', textAlign: 'left', p: 2, borderRadius: 'var(--radius-lg)', border: '1px solid var(--border-1)', backgroundColor: 'var(--neutral-99)', '&:hover': { borderColor: 'var(--primary-60)' } }}
        >
          <Icon name="folder_special" style={{ color: 'var(--fg-3)' }} />
          <Typography variant="body2" sx={{ fontWeight: 600, mt: 1 }} noWrap>
            {c.title}
          </Typography>
          <Typography variant="caption" sx={{ color: 'var(--fg-3)' }}>
            {`${c.source_count} source${c.source_count === 1 ? '' : 's'}${c.sub_collection_count ? ` · ${c.sub_collection_count} sub-collection${c.sub_collection_count === 1 ? '' : 's'}` : ''}`}
          </Typography>
        </ButtonBase>
      ))}
    </Box>
  );
}

function PeopleCell({ people }: { people: CollectionSource['people'] }) {
  if (!people.length) return null;
  return (
    <Stack direction="row" spacing={0.5} useFlexGap sx={{ flexWrap: 'wrap' }}>
      {people.map((p) => (
        <Chip
          key={`${p.person_id}-${p.role}`}
          size="small"
          variant={p.role === 'mentioned' ? 'outlined' : 'filled'}
          label={
            <span>
              <EntityLink id={p.person_id} displayName={p.display_name} tone="inherit" />
              <span style={{ color: 'var(--fg-3)' }}> · {ROLE_LABEL[p.role]}</span>
            </span>
          }
        />
      ))}
    </Stack>
  );
}

function CollectionView({ collectionId, all, onNewSub }: { collectionId: string; all: CollectionNode[]; onNewSub: () => void }) {
  const qc = useQueryClient();
  const { params, set: setUrl } = useUrlParams();
  const filter: CollectionFilter = {
    ...(params.get('person') ? { person_id: params.get('person')! } : {}),
    ...(params.get('role') ? { role: params.get('role') as SourceRole } : {}),
    ...(params.get('year') ? { year: Number(params.get('year')) } : {}),
    ...(params.get('sub') === '1' ? { include_subcollections: true } : {}),
    limit: 1000,
  };
  // Keep the list on screen while a changed filter loads (no flash to a skeleton).
  const q = useQuery({ queryKey: collectionKeys.one(collectionId, filter), queryFn: ({ signal }) => getCollection(collectionId, filter, { signal }), placeholderData: keepPreviousData });
  const [editing, setEditing] = useState(false);
  const [adding, setAdding] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: ['collections'] });
  // Filters refine the same collection: replace (docs/ui/ui-rules.md §2.4).
  const setParam = (k: string, v: string | null) => setUrl({ [k]: v, ...(k === 'person' && !v ? { role: null } : {}) }, 'replace');

  if (q.isLoading) return <Skeleton variant="rectangular" height={320} />;
  if (q.isError || !q.data) return <ProblemDetailsDisplay error={q.error} />;
  const d: CollectionDetail = q.data.data;
  const kids = childrenOf(all);
  const blocked = descendants(kids, collectionId);
  const filtered = Boolean(filter.person_id || filter.year);

  const remove = async (sourceId: string) => {
    setError(null);
    try {
      await updateCollectionItems({ collection_id: collectionId, remove_sources: [sourceId] });
      await refresh();
    } catch (e) {
      setError((e as Error).message || 'Could not remove the source');
    }
  };

  return (
    <Box data-testid="collection-view">
      {d.breadcrumb.length > 0 && (
        <Breadcrumbs sx={{ mb: 1 }}>
          <Link to="/collections">Collections</Link>
          {d.breadcrumb.map((b) => (
            <Link key={b.id} to={`/collections/${b.id}`}>
              {b.title}
            </Link>
          ))}
        </Breadcrumbs>
      )}
      {/* Rootline 2.0: same heading layout as an album (title first, actions wrap below when narrow). */}
      <Box sx={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 2, flexWrap: 'wrap', mb: 2 }}>
        <Box sx={{ minWidth: 0, flex: '1 1 260px' }}>
          <Typography component="h1" sx={{ fontFamily: 'var(--font-display)', fontSize: 'var(--text-headline)', lineHeight: 1.15 }}>
            {d.collection.title}
          </Typography>
          <Typography variant="body2" sx={{ color: 'var(--fg-3)', mt: 0.5 }}>
            {`${d.collection.source_count} source${d.collection.source_count === 1 ? '' : 's'}`}
            {d.collection.visibility === 'private' ? ' · Private' : ''}
          </Typography>
        </Box>
        <Can cap="write">
          <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap' }}>
            <Button size="small" variant="contained" startIcon={<Icon name="add" />} onClick={() => setAdding(true)}>
              Add sources
            </Button>
            <Button size="small" startIcon={<Icon name="edit" />} onClick={() => setEditing(true)}>
              Edit
            </Button>
            <Button size="small" color="inherit" startIcon={<Icon name="delete" />} onClick={() => setDeleting(true)} data-testid="collection-delete">
              Delete
            </Button>
            <Button size="small" startIcon={<Icon name="create_new_folder" />} onClick={onNewSub}>
              Sub-collection
            </Button>
          </Stack>
        </Can>
      </Box>
      {d.collection.description && (
        <Box sx={{ mb: 3, color: 'var(--fg-2)' }}>
          <Markdown className="md-compact">{d.collection.description}</Markdown>
        </Box>
      )}
      {error && (
        <Alert severity="error" onClose={() => setError(null)} sx={{ mb: 2 }}>
          {error}
        </Alert>
      )}
      {d.sub_collections.length > 0 && (
        <Box sx={{ mb: 3 }}>
          <Typography variant="overline">Sub-collections</Typography>
          <CollectionCards list={d.sub_collections} />
        </Box>
      )}

      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} useFlexGap sx={{ mb: 2, alignItems: { sm: 'center' }, flexWrap: 'wrap' }} role="group" aria-label="Filters">
        <TextField select size="small" label="Person" value={filter.person_id ?? ''} slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }} onChange={(e) => setParam('person', e.target.value || null)} sx={{ minWidth: 220 }}>
          <MenuItem value="">Everyone</MenuItem>
          {d.filters.people.map((p) => (
            <MenuItem key={p.person_id} value={p.person_id}>
              {`${p.display_name ?? p.person_id} (${p.count})`}
            </MenuItem>
          ))}
        </TextField>
        <TextField select size="small" label="As" value={filter.role ?? ''} slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }} onChange={(e) => setParam('role', e.target.value || null)} disabled={!filter.person_id} sx={{ minWidth: 140 }}>
          <MenuItem value="">Any role</MenuItem>
          {SOURCE_ROLES.map((r) => (
            <MenuItem key={r} value={r}>
              {ROLE_LABEL[r]}
            </MenuItem>
          ))}
        </TextField>
        <TextField select size="small" label="Year" value={filter.year ? String(filter.year) : ''} slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }} onChange={(e) => setParam('year', e.target.value || null)} sx={{ minWidth: 140 }}>
          <MenuItem value="">All years</MenuItem>
          {d.filters.years.map((y) => (
            <MenuItem key={y.year} value={String(y.year)}>
              {`${y.year} (${y.count})`}
            </MenuItem>
          ))}
        </TextField>
        {d.sub_collections.length > 0 && (
          <FormControlLabel control={<Switch size="small" checked={Boolean(filter.include_subcollections)} onChange={(e) => setParam('sub', e.target.checked ? '1' : null)} />} label="Include sub-collections" />
        )}
      </Stack>

      {d.sources.length === 0 ? (
        <Typography variant="body2" sx={{ color: 'var(--fg-3)' }}>
          {filtered ? 'No sources match these filters.' : 'No sources in this collection yet.'}
        </Typography>
      ) : (
        <Table size="small" aria-label="Sources in this collection">
          <TableHead>
            <TableRow>
              <TableCell sx={{ width: 140 }}>Date</TableCell>
              <TableCell>Source</TableCell>
              <TableCell>People</TableCell>
              <TableCell sx={{ width: 48 }} />
            </TableRow>
          </TableHead>
          <TableBody>
            {d.sources.map((s) => (
              <TableRow key={s.id} hover>
                <TableCell sx={{ whiteSpace: 'nowrap', color: s.date ? undefined : 'var(--fg-3)' }}>{s.date ?? 'Undated'}</TableCell>
                <TableCell>
                  <EntityLink id={s.id} displayName={s.title} />
                </TableCell>
                <TableCell>
                  <PeopleCell people={s.people} />
                </TableCell>
                <TableCell>
                  <Can cap="write">
                    <Tooltip title="Remove from this collection (the source stays)">
                      <IconButton size="small" aria-label={`Remove ${s.title ?? s.id} from this collection`} onClick={() => void remove(s.id)}>
                        <Icon name="remove_circle_outline" />
                      </IconButton>
                    </Tooltip>
                  </Can>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {d.total > d.sources.length && (
        <Typography variant="caption" sx={{ color: 'var(--fg-3)', display: 'block', mt: 1 }}>
          {`Showing the first ${d.sources.length} of ${d.total}.`}
        </Typography>
      )}

      {editing && (
        <CollectionDialog
          heading="Edit collection"
          submitLabel="Save"
          initial={{ title: d.collection.title, description: d.collection.description, parent_id: d.collection.parent_id }}
          parents={all.filter((c) => !blocked.has(c.id))}
          onClose={() => setEditing(false)}
          onSubmit={async (v) => {
            await updateCollection({
              collection_id: collectionId,
              ...(v.title !== d.collection.title ? { title: v.title } : {}),
              ...(v.description !== d.collection.description ? { description: v.description } : {}),
              ...(v.parent_id !== d.collection.parent_id ? { parent_id: v.parent_id } : {}),
            }).catch((e: Error) => {
              if (/nothing to change/.test(e.message)) return;
              throw e;
            });
            await refresh();
          }}
        />
      )}
      {deleting && (
        <ConfirmDeleteDialog
          title={`Delete “${d.collection.title}”?`}
          confirmLabel="Delete collection"
          onClose={() => setDeleting(false)}
          onConfirm={async () => {
            await deleteCollection(collectionId);
            await refresh();
            navigate(d.collection.parent_id ? `/collections/${d.collection.parent_id}` : '/collections');
          }}
        >
          Only the collection goes: its {d.collection.source_count} source{d.collection.source_count === 1 ? '' : 's'} stay in the archive and in any other collection
          {d.sub_collections.length ? ', and its sub-collections move up a level' : ''}.
        </ConfirmDeleteDialog>
      )}
      {adding && (
        <AddSourcesDialog
          existing={new Set(filtered ? [] : d.sources.map((s) => s.id))}
          onClose={() => setAdding(false)}
          onAdd={async (ids) => {
            await updateCollectionItems({ collection_id: collectionId, add_sources: ids });
            await refresh();
          }}
        />
      )}
    </Box>
  );
}
