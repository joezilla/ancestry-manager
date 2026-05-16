import { useQuery } from '@tanstack/react-query';
import { getPersonById } from '../../api/entities';

/**
 * Story 12.3 — Asymmetric-relation detector for `<FamilyCard>`.
 *
 * Returns one of four states so FamilyCard can distinguish a verified
 * asymmetry from "could-not-verify" (e.g., the other person's record
 * failed to load). The prior version collapsed errors into `null` and
 * masked real warnings.
 */

import type { AsymmetricState } from './asymmetric-state';

const RECIPROCAL: Record<string, string> = {
  parent: 'child',
  child: 'parent',
  spouse: 'spouse',
  partner: 'partner',
  sibling: 'sibling',
  guardian: 'ward',
  ward: 'guardian',
  godparent: 'godchild',
  godchild: 'godparent',
};

export function useAsymmetricCheck(
  focalPersonId: string | undefined,
  otherPersonId: string | undefined,
  kindFromFocal: string,
): AsymmetricState {
  const reciprocalKind = RECIPROCAL[kindFromFocal];
  const query = useQuery({
    queryKey: ['person', otherPersonId] as const,
    queryFn: () => getPersonById(otherPersonId!),
    enabled:
      typeof otherPersonId === 'string' &&
      otherPersonId.length > 0 &&
      typeof focalPersonId === 'string' &&
      focalPersonId.length > 0 &&
      typeof reciprocalKind === 'string',
    staleTime: 5 * 60 * 1000,
  });

  if (!focalPersonId || !otherPersonId || !reciprocalKind) return 'idle';
  if (query.isError) return 'unverifiable';
  if (query.isLoading || !query.data) return 'loading';

  const otherRelations = query.data.data.frontmatter.relations ?? [];
  const hasReciprocal = otherRelations.some(
    (r) => r.kind === reciprocalKind && r.other_id === focalPersonId,
  );
  return hasReciprocal ? 'symmetric' : 'asymmetric';
}
