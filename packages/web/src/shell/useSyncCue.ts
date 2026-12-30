import { useQuery } from '@tanstack/react-query';
import { dataSyncKey, getSyncStatus } from '../api/data-sync';

/**
 * Story 32.8 — how many changes GitHub has that this copy hasn't got (local
 * mode, owner only). Asks GitHub every five minutes while the app is open (not
 * in a background tab); 0 when unknown, level, off main or not allowed.
 */
export function useSyncCue(enabled: boolean): number {
  const q = useQuery({
    queryKey: [...dataSyncKey, 'checked'],
    queryFn: ({ signal }) => getSyncStatus(true, { signal }),
    enabled,
    refetchInterval: 5 * 60_000,
    staleTime: 60_000,
    retry: false,
  });
  const s = q.data;
  return enabled && s && s.mode === 'local' && s.on_main ? (s.behind ?? 0) : 0;
}
