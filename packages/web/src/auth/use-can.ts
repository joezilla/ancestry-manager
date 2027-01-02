import { useSession, type Mode } from './session-store';
import type { Role } from '../api/auth';
import { useBranchIsYours, useViewedBranch } from '../branch/branch-store';

/**
 * What the signed-in role may do, mirroring the server's
 * permission table (spec §4) for session users. Used to HIDE controls; the
 * server still enforces every rule. Local mode: everything.
 */
export type Capability = 'read' | 'review' | 'self' | 'write' | 'approve' | 'export' | 'maintenance' | 'settings' | 'users' | 'shares';

const ROLE_CAPS: Record<Role, ReadonlySet<Capability>> = {
  owner: new Set(['read', 'review', 'self', 'write', 'approve', 'export', 'maintenance', 'settings', 'users', 'shares']),
  editor: new Set(['read', 'review', 'self', 'write', 'approve', 'export']),
  viewer: new Set(['read', 'review', 'self']),
};

export function canRole(role: Role | undefined, mode: Mode, cap: Capability): boolean {
  if (mode !== 'auth') return true;
  return role ? ROLE_CAPS[role].has(cap) : false;
}

/**
 * A snapshot (`snap/…`) is read only for everyone, in local mode
 * too: nothing that writes or approves is offered while one is viewed. Checked
 * before `canRole`, which stays pure for its callers. `export`
 * too (the server refuses GEDCOM export on a read-only ref, 409 read_only_ref).
 */
const READ_ONLY_REF_BLOCKS: ReadonlySet<Capability> = new Set(['write', 'approve', 'export']);

/** Who is looking, for workspace rules: their username and effective workspace. */
export interface Viewer {
  username?: string | null;
  workspace?: string | null;
  /** The viewed branch is theirs (the server's `yours`); null or absent: not known. */
  yours?: boolean | null;
}

const WORKSPACE_BLOCKS: ReadonlySet<Capability> = new Set(['write', 'approve']);

/** What someone else's `ai/` branch refuses (the server treats export as a write there). */
const AGENT_BRANCH_BLOCKS: ReadonlySet<Capability> = new Set(['write', 'approve', 'export']);

/**
 * Mirrors the server's branch-write policy, `ai/…`: an agent's
 * branch takes changes from its opener, or from someone who may approve and
 * has no workspace of their own. Until the branch list says it is yours, a
 * principal without that override is not offered changes there.
 */
export function mayChangeAgentBranch(role: Role | undefined, mode: Mode, viewer: Viewer): boolean {
  if (mode !== 'auth') return true; // local mode: the owner
  if (canRole(role, mode, 'approve') && !viewer.workspace) return true;
  return viewer.yours === true;
}

/** The username a `work/<user>/…` branch belongs to, or null (any letter case, as the server). */
export function workspaceUserOf(branch: string): string | null {
  const m = /^(?:refs\/heads\/)?work\/([^/]+)\/./i.exec(branch);
  return m ? m[1]!.toLowerCase() : null;
}

/**
 * Mirrors the server: who may merge a branch into main: anyone
 * with `approve` (and no workspace of their own, see `useCanOnMain`); a
 * workspace only the owner (spec §11: the owner reviews it).
 */
export function mayMergeBranch(name: string, can: { approve: boolean; owner: boolean }): boolean {
  return can.approve && (workspaceUserOf(name) === null || can.owner);
}

/** A non-owner's effective workspace (editors only), else null. */
export function effectiveWorkspace(user: { role?: Role; default_branch?: string | null } | null | undefined): string | null {
  return user && user.role === 'editor' && user.default_branch ? user.default_branch : null;
}

export function canOnBranch(role: Role | undefined, mode: Mode, cap: Capability, branch: string, viewer: Viewer = {}): boolean {
  if (branch.startsWith('snap/') && READ_ONLY_REF_BLOCKS.has(cap)) return false;
  // Mirrors the server: someone else's workspace is theirs and the owner's;
  // a workspace user doesn't change main directly.
  if (mode === 'auth' && role !== 'owner' && WORKSPACE_BLOCKS.has(cap)) {
    const owner = workspaceUserOf(branch);
    if (owner !== null && owner !== viewer.username) return false;
    if (branch === 'main' && viewer.workspace) return false;
  }
  if (branch.startsWith('ai/') && AGENT_BRANCH_BLOCKS.has(cap) && !mayChangeAgentBranch(role, mode, viewer)) return false;
  return canRole(role, mode, cap);
}

export function useCan(cap: Capability): boolean {
  const mode = useSession((s) => s.mode);
  const role = useSession((s) => s.user?.role);
  const username = useSession((s) => s.user?.username ?? null);
  const workspace = useSession((s) => effectiveWorkspace(s.user));
  const branch = useViewedBranch();
  const yours = useBranchIsYours(branch);
  return canOnBranch(role, mode, cap, branch, { username, workspace, yours });
}

/**
 * What the role may do on main's refs, whatever branch the tab
 * views: for main-only actions (take a snapshot, make or discard a branch,
 * delete a snapshot), which work the same while a snapshot is viewed.
 */
export function useCanOnMain(cap: Capability): boolean {
  const mode = useSession((s) => s.mode);
  const role = useSession((s) => s.user?.role);
  const workspace = useSession((s) => effectiveWorkspace(s.user));
  // A workspace user can't merge or undo merges (the server answers workspace_only).
  if (cap === 'approve' && mode === 'auth' && workspace) return false;
  return canRole(role, mode, cap);
}

/** The signed-in user's effective workspace (null: main is theirs to change). */
export function useMyWorkspace(): string | null {
  return useSession((s) => (s.mode === 'auth' ? effectiveWorkspace(s.user) : null));
}
