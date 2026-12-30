import { apiGet, apiPost, type ApiOptions } from './client';

/**
 * Story 32.8 — this copy of the data repo against GitHub, and a full sync
 * (fetch, fast-forward or merge, push). Mirrors the server's DataSyncStatus.
 */
export interface DataSyncStatus {
  mode: 'local' | 'server';
  remote: string | null;
  has_remote: boolean;
  branch: string | null;
  on_main: boolean;
  ahead: number | null;
  behind: number | null;
  checked_at: string | null;
  check_error: string | null;
  running: boolean;
  last_sync: { at: string; outcome: SyncOutcome; pulled: number; pushed: boolean; error?: string } | null;
}

export type SyncOutcome = 'up-to-date' | 'pushed' | 'pulled' | 'merged' | 'conflict' | 'blocked' | 'offline' | 'auth-failed' | 'no-remote' | 'busy';

export const dataSyncKey = ['data-sync'] as const;

/** `check`: ask GitHub first (a fetch); otherwise the last fetched state. */
export async function getSyncStatus(check: boolean, opts?: ApiOptions): Promise<DataSyncStatus> {
  return (await apiGet<DataSyncStatus>(`/api/sync/status${check ? '?check=true' : ''}`, opts)).data;
}

export async function syncWithGitHub(): Promise<DataSyncStatus> {
  return (await apiPost<Record<string, never>, DataSyncStatus>('/api/sync', {})).data;
}

/** A plain sentence for a finished sync. */
export function syncOutcomeText(s: NonNullable<DataSyncStatus['last_sync']>): { severity: 'success' | 'info' | 'warning' | 'error'; text: string } {
  const n = (k: number) => `${k} ${k === 1 ? 'change' : 'changes'}`;
  switch (s.outcome) {
    case 'up-to-date':
      return { severity: 'success', text: 'Already up to date with GitHub.' };
    case 'pulled':
      return { severity: 'success', text: `Got ${n(s.pulled)} from GitHub.` };
    case 'merged':
      return { severity: 'success', text: `Got ${n(s.pulled)} from GitHub and combined them with this copy’s own${s.pushed ? ', then sent everything to GitHub' : ''}.` };
    case 'pushed':
      return { severity: 'success', text: s.pulled ? `Got ${n(s.pulled)} and sent this copy’s changes to GitHub.` : 'Sent this copy’s changes to GitHub.' };
    case 'conflict':
      return { severity: 'error', text: `${s.error ?? 'GitHub has changes that conflict with this copy.'} Resolve it in the data folder with git, then sync again.` };
    case 'offline':
      return { severity: 'warning', text: 'GitHub could not be reached. Check the network and try again.' };
    case 'auth-failed':
      return { severity: 'error', text: 'GitHub refused this computer’s key. Check that git can push from the data folder.' };
    case 'no-remote':
      return { severity: 'info', text: 'This copy has no GitHub remote, so there is nothing to sync with.' };
    case 'busy':
      return { severity: 'warning', text: 'The archive was busy saving. Try again in a moment.' };
    default:
      return { severity: 'warning', text: s.error ?? 'The sync could not finish.' };
  }
}
