import { useSession } from './session-store';
import type { Role } from '../api/auth';

/**
 * Story 27.7 — what the signed-in role may do, mirroring the server's
 * permission table (spec §4) for session users. Used to HIDE controls; the
 * server still enforces every rule. Local mode: everything.
 */
export type Capability = 'read' | 'review' | 'self' | 'write' | 'approve' | 'export' | 'maintenance' | 'settings' | 'users' | 'shares';

const ROLE_CAPS: Record<Role, ReadonlySet<Capability>> = {
  owner: new Set(['read', 'review', 'self', 'write', 'approve', 'export', 'maintenance', 'settings', 'users', 'shares']),
  editor: new Set(['read', 'review', 'self', 'write', 'approve', 'export']),
  viewer: new Set(['read', 'review', 'self']),
};

export function canRole(role: Role | undefined, mode: 'unknown' | 'local' | 'auth', cap: Capability): boolean {
  if (mode !== 'auth') return true;
  return role ? ROLE_CAPS[role].has(cap) : false;
}

export function useCan(cap: Capability): boolean {
  const mode = useSession((s) => s.mode);
  const role = useSession((s) => s.user?.role);
  return canRole(role, mode, cap);
}
