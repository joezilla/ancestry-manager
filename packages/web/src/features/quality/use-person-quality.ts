import { useQuery } from '@tanstack/react-query';
import { getPersonQuality } from '../../api/quality';
import { readLineageAnchor } from '../person/use-lineage-path';

/**
 * Epic 23 — one person's record score. Weighted from the "you" anchor when
 * set (the rank depends on it; the score itself doesn't).
 */
export function usePersonQuality(personId: string | undefined) {
  const home = readLineageAnchor();
  return useQuery({
    queryKey: ['quality', 'person', personId ?? '', home ?? ''],
    queryFn: ({ signal }) => getPersonQuality(personId!, home, { signal }),
    enabled: typeof personId === 'string' && personId.length > 0,
    staleTime: 30_000,
  });
}
