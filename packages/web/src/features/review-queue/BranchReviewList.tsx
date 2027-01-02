import { Box, Link as MuiLink, Skeleton, Typography } from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { branchesKey, getBranches, type BranchInfo } from '../../api/branches';
import { getBranchChanges } from '../../api/diff';
import { isMe, reviewItemTitle } from '../../branch/branch-words';
import { useSession } from '../../auth/session-store';
import { Icon, IdCopy } from '../../ui';
import { Link as RouterLink } from '../../ui/Link';
import { formatRelativeTimeShort } from '../../ui/format-relative-time';
import { typePlural } from './branch-review';

/**
 * Story 29.7 (AC1) — branches waiting for review, in the same queue as
 * proposals (git-refs-spec §11): a branch whose latest review request is newer
 * than its latest write. One card per branch (the queue's card look); opening
 * one goes to its review page (push).
 */

/** The branches whose review is requested (shared `branchesKey` query, as the switcher). */
export function useBranchesWaiting(): { branches: BranchInfo[]; isLoading: boolean } {
  const q = useQuery({ queryKey: branchesKey, queryFn: ({ signal }) => getBranches({ signal }), retry: false, staleTime: 30_000 });
  const all = q.isError || !Array.isArray(q.data?.data?.branches) ? [] : q.data!.data.branches;
  return { branches: all.filter((b) => b.review?.requested === true), isLoading: q.isLoading };
}

/** Where a branch's review page is. */
export const branchReviewHref = (name: string) => `/review-queue/branch?name=${encodeURIComponent(name)}`;

function ChangeCounts({ name }: { name: string }) {
  const q = useQuery({
    queryKey: ['branch-review-summary', name],
    queryFn: async ({ signal }) => (await getBranchChanges(name, { limit: 1 }, { signal })).data.summary ?? null,
    retry: false,
    staleTime: 30_000,
  });
  if (q.isLoading) return <Skeleton variant="text" width={120} />;
  const s = q.data;
  if (!s) return null;
  const parts = Object.entries(s.counts)
    .map(([type, c]) => ({ type, n: Object.values(c).reduce((a, b) => a + b, 0) }))
    .filter((p) => p.n > 0)
    .map((p) => `${typePlural(p.type)} ${p.n}`);
  return (
    <span data-testid={`branch-review-counts-${name}`}>
      {s.total} record{s.total === 1 ? '' : 's'}
      {parts.length > 0 ? ` (${parts.join(', ')})` : ''}
    </span>
  );
}

export function BranchReviewList() {
  const { branches } = useBranchesWaiting();
  const me = useSession((s) => s.user?.username ?? null);
  if (branches.length === 0) return null;
  return (
    <Box component="section" aria-labelledby="branch-review-heading" sx={{ mb: 2 }} data-testid="branch-review-list">
      <Typography id="branch-review-heading" component="h2" sx={{ fontSize: 'var(--text-title-sm)', fontWeight: 600, mb: 1 }}>
        Branches waiting for review
      </Typography>
      <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0, display: 'flex', flexDirection: 'column', gap: 1 }}>
        {branches.map((b) => (
          <Box
            component="li"
            key={b.name}
            data-testid={`branch-review-item-${b.name}`}
            sx={{ display: 'flex', alignItems: 'flex-start', gap: 1, p: 1.5, borderRadius: 3, bgcolor: 'var(--surface)', border: '1px solid var(--border-1)', minWidth: 0 }}
          >
            <Box sx={{ color: 'var(--accent)', pt: 0.25, display: 'flex' }}>
              <Icon name="call_split" />
            </Box>
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <MuiLink
                component={RouterLink}
                to={branchReviewHref(b.name)}
                underline="hover"
                sx={{ fontWeight: 600, fontSize: 'var(--text-body)', color: 'var(--fg-1)', display: 'inline-flex', alignItems: 'center', minHeight: 40, overflowWrap: 'anywhere' }}
              >
                {reviewItemTitle(b)}
              </MuiLink>
              {b.review?.summary && (
                <Box sx={{ fontSize: 'var(--text-body-sm)', color: 'var(--fg-2)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={b.review.summary}>
                  {b.review.summary}
                </Box>
              )}
              <Box sx={{ display: 'flex', flexWrap: 'wrap', columnGap: 1, rowGap: 0.25, mt: 0.5, fontSize: 'var(--text-label)', color: 'var(--fg-3)' }}>
                <span>
                  Review requested{b.review?.by ? ` by ${isMe(b.review.by, me) ? 'you' : b.review.by}` : ''}
                  {b.review?.at ? ` · ${formatRelativeTimeShort(b.review.at)}` : ''}
                </span>
                <span aria-hidden>·</span>
                <ChangeCounts name={b.name} />
                {(b.pending_proposals ?? 0) > 0 && (
                  <Box component="span" sx={{ color: 'var(--secondary-40)' }}>
                    · {b.pending_proposals} proposal{b.pending_proposals === 1 ? '' : 's'} still waiting on it
                  </Box>
                )}
              </Box>
            </Box>
            <IdCopy id={b.name} size="medium" />
          </Box>
        ))}
      </Box>
    </Box>
  );
}
