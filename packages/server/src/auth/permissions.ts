import type { Principal, Role } from '@otlet/core';

/**
 * The one permission table (ADR-P4 decision 4, spec §4).
 *
 * Every HTTP route (method + Fastify route PATTERN, HEAD follows GET) and every
 * MCP tool has exactly one capability. A route without an entry stops the
 * server at startup (onRoute hook in app.ts); an MCP tool without one is
 * refused. permissions.test.ts fails when this table and the code disagree,
 * so adding a route means adding its line here, on purpose.
 *
 * Everyone with an account reads everything (owner's decision, 2026-12-25):
 * `read` and `review` are held by every role. Roles limit changes.
 *
 * Generated from app.printRoutes() (auth mode, with MCP settings) and MCP
 * tools/list on 2026-12-25, then classified by hand.
 */

export type Capability =
  | 'public'
  | 'read'
  | 'review'
  | 'share_read'
  | 'write'
  | 'approve'
  | 'export'
  | 'maintenance'
  | 'settings'
  | 'users'
  | 'self'
  | 'shares'
  | 'token';

export const CAPABILITIES: readonly Capability[] = ['public', 'read', 'review', 'share_read', 'write', 'approve', 'export', 'maintenance', 'settings', 'users', 'self', 'shares', 'token'];

export const HTTP_PERMISSIONS: Readonly<Record<string, Capability>> = {
  // public
  'GET /*': 'public',
  'GET /api/auth/session': 'public',
  'GET /api/auth/setup': 'public',
  'GET /api/health': 'public',
  'POST /api/auth/login': 'public',
  'POST /api/auth/setup': 'public',
  // self
  'DELETE /api/tokens/:id': 'self',
  'GET /api/tokens': 'self',
  'POST /api/tokens': 'self',
  'POST /api/auth/logout': 'self',
  'POST /api/auth/logout_all': 'self',
  'POST /api/auth/password': 'self',
  // read
  'GET /api/albums': 'read',
  'GET /api/albums/:id': 'read',
  'GET /api/attachment': 'read',
  'GET /api/attachment_thumbnail/:id': 'read',
  'GET /api/attachments/:id/translations/:language': 'read',
  'GET /api/blob_queue': 'read',
  'GET /api/categories': 'read',
  'GET /api/collections': 'read',
  'GET /api/collections/library': 'read',
  'GET /api/collections/:id': 'read',
  'GET /api/events': 'read',
  'GET /api/get_backlinks': 'read',
  'GET /api/get_entity': 'read',
  // A person's own display preferences (routes/preferences.ts): `read`, so a session,
  // the person's own tokens and local mode reach them; they change nothing in the archive.
  // PATCH is a write needing only `read` on purpose: it touches only the caller's own
  // preference row (theme, markers), never archive data; `self` would shut out tokens and
  // local mode. Share links hold only `share_read` and are refused; sessions still need CSRF.
  'GET /api/me/preferences': 'read',
  'PATCH /api/me/preferences': 'read',
  'GET /api/person_documents/:id': 'read',
  'POST /api/resolve_names': 'read',
  'GET /api/person_gallery': 'read',
  'GET /api/photos': 'read',
  'GET /api/photos/library': 'read',
  'GET /api/photos/:id': 'read',
  'GET /api/query': 'read',
  'GET /api/saved_views': 'read',
  'GET /api/search': 'read',
  'GET /api/serve_attachment/:id': 'read',
  'GET /api/smart_groups': 'read',
  'GET /api/smart_groups/:id': 'read',
  'GET /api/source_people/:id': 'read',
  'GET /api/stats': 'read',
  'POST /api/get_backlinks': 'read',
  'POST /api/get_entity': 'read',
  'POST /api/query': 'read',
  'POST /api/search': 'read',
  'POST /api/tree_neighborhood': 'read',
  // review
  'GET /api/get_staged_write': 'review',
  'GET /api/list_batches': 'review',
  'GET /api/list_staged_writes': 'review',
  'GET /api/quality': 'review',
  'GET /api/quality/issues': 'review',
  'GET /api/quality/people': 'review',
  'GET /api/quality/person/:id': 'review',
  'GET /api/staged-writes/stream': 'review',
  'GET /api/todos': 'review',
  'GET /api/todos/:id': 'review',
  'POST /api/get_staged_write': 'review',
  'POST /api/list_batches': 'review',
  'POST /api/list_staged_writes': 'review',
  'POST /api/quality/scores': 'review',
  // write
  'DELETE /api/albums/:id': 'write',
  'DELETE /api/collections/:id': 'write',
  'DELETE /api/photos/:id': 'write',
  'DELETE /api/saved_views/:id': 'write',
  'DELETE /api/smart_groups/:id': 'write',
  'PATCH /api/saved_views/:id': 'write',
  'PATCH /api/smart_groups/:id': 'write',
  'PATCH /api/todos/:id': 'write',
  'POST /api/attach_portrait_to_person': 'write',
  'POST /api/attach_to_entity': 'write',
  'POST /api/create_album': 'write',
  'POST /api/create_collection': 'write',
  'POST /api/create_artifact': 'write',
  'POST /api/create_attachment': 'write',
  'POST /api/create_conclusion': 'write',
  'POST /api/create_evidence': 'write',
  'POST /api/create_note': 'write',
  'POST /api/create_person': 'write',
  'POST /api/create_photo': 'write',
  'POST /api/create_source': 'write',
  'POST /api/delete_conclusion': 'write',
  'POST /api/end_batch': 'write',
  'POST /api/mark_disambiguation_relation': 'write',
  'POST /api/quality/todos': 'write',
  'POST /api/saved_views': 'write',
  'POST /api/smart_groups': 'write',
  'POST /api/start_batch': 'write',
  'POST /api/todos': 'write',
  'POST /api/update_album': 'write',
  'POST /api/update_album_items': 'write',
  'POST /api/update_collection': 'write',
  'POST /api/update_collection_items': 'write',
  'POST /api/update_artifact_metadata': 'write',
  'POST /api/update_attachment_transcription': 'write',
  'POST /api/update_attachment_translation': 'write',
  'POST /api/update_conclusion': 'write',
  'POST /api/update_evidence_attachments': 'write',
  'POST /api/update_person_attachments': 'write',
  'POST /api/update_person_metadata': 'write',
  'POST /api/update_person_relations': 'write',
  'POST /api/update_photo': 'write',
  'POST /api/update_place_metadata': 'write',
  'POST /api/update_source_attachments': 'write',
  'POST /api/update_source_metadata': 'write',
  'POST /api/update_source_people': 'write',
  'POST /api/update_source_regions': 'write',
  'POST /api/upload_attachment': 'write',
  // approve
  'POST /api/approve_staged_write': 'approve',
  'POST /api/bulk_approve_staged_writes': 'approve',
  'POST /api/bulk_reject_staged_writes': 'approve',
  'POST /api/reject_staged_write': 'approve',
  'POST /api/update_staged_payload': 'approve',
  // export
  'POST /api/export_gedcom_7': 'export',
  // maintenance
  'GET /api/blobs/audit': 'maintenance',
  'GET /api/blobs/unreferenced': 'maintenance',
  'GET /api/blobs/content/:sha256': 'maintenance',
  'GET /api/blobs/verify/:sha256': 'maintenance',
  'GET /api/perf_stats': 'maintenance',
  'POST /api/blobs/delete_unreferenced': 'maintenance',
  'POST /api/perf_reset': 'maintenance',
  // settings
  // The working branch (local mode only).
  'GET /api/branches': 'read',
  'POST /api/branches': 'write',
  // Your own branch with write; anyone else's needs approve (checked in the handler).
  'POST /api/branches/discard': 'write',
  // Discarded tips (abandoned hypotheses) with their reasoning.
  'GET /api/branches/discarded': 'read',
  'POST /api/branches/review': 'write',
  // Open the caller's workspace (work/<username>/main) when it is missing
  'POST /api/branches/workspace': 'write',
  // Merging into main and undoing a merge need approve; updating a branch from main is
  // like a write on it (your own branch, else approve: checked in the handler).
  'POST /api/branches/merge': 'approve',
  'POST /api/branches/update': 'write',
  'POST /api/branches/undo-merge': 'approve',
  'GET /api/branches/merges': 'read',
  // The merge plan alone (a dry run) for every reader: the review page is read only without approve.
  'GET /api/branches/merge-plan': 'read',
  // Per-record diff (main-only: refs are explicit).
  'GET /api/branches/changes': 'read',
  'GET /api/diff': 'read',
  // Snapshots (main-only; deleting is the owner's, web only).
  'GET /api/snapshots': 'read',
  'GET /api/snapshots/changes': 'read',
  'POST /api/snapshots': 'write',
  'DELETE /api/snapshots/:slug': 'settings',
  'GET /api/server/setup': 'settings',
  'POST /api/server/deploy-key': 'settings',
  'POST /api/server/test/git': 'settings',
  'POST /api/server/test/blobs': 'settings',
  'PUT /api/server/settings': 'settings',
  'POST /api/server/finish': 'settings',
  'GET /api/server/sync': 'settings',
  'POST /api/server/sync': 'settings',
  'POST /api/server/sync/resume': 'settings',
  // Sync with GitHub from the app (local and server mode).
  'GET /api/sync/status': 'settings',
  'POST /api/sync': 'settings',
  'DELETE /api/settings/mcp/token': 'settings',
  'GET /api/settings/mcp': 'settings',
  'POST /api/settings/mcp/token': 'settings',
  'PUT /api/settings/mcp': 'settings',
  // users
  'DELETE /api/users/:id': 'users',
  'GET /api/audit': 'users',
  'GET /api/users': 'users',
  'PATCH /api/users/:id': 'users',
  'POST /api/users': 'users',
  'POST /api/users/:id/reset_password': 'users',
  'POST /api/users/:id/unlock': 'users',
  // token
  'DELETE /mcp': 'token',
  'GET /mcp': 'token',
  'POST /mcp': 'token',
};

export const MCP_PERMISSIONS: Readonly<Record<string, Capability>> = {
  // read
  'find_photos': 'read',
  'get_collection': 'read',
  'get_source_people': 'read',
  'list_collections': 'read',
  'get_album': 'read',
  'get_attachment_translation': 'read',
  'get_entity': 'read',
  'get_photo': 'read',
  'list_albums': 'read',
  'list_branches': 'read',
  // An agent's branch: open, ask for review, discard (own branch; approve for others).
  'open_branch': 'write',
  'request_branch_review': 'write',
  'discard_branch': 'write',
  // Merge per record (approve), bring main into a branch (own branch), undo, list.
  'merge_branch': 'approve',
  'update_branch_from_main': 'write',
  'undo_merge': 'approve',
  'list_merges': 'read',
  'diff_entity': 'read',
  'get_branch_changes': 'read',
  'list_snapshots': 'read',
  'query': 'read',
  'search': 'read',
  // review
  'get_tree_quality': 'review',
  'list_batches': 'review',
  'list_staged_writes': 'review',
  'list_todos': 'review',
  // write
  'add_todo': 'write',
  'create_snapshot': 'write',
  'attach_portrait_to_person': 'write',
  'attach_to_entity': 'write',
  'create_album': 'write',
  'create_collection': 'write',
  'create_artifact': 'write',
  'create_attachment': 'write',
  'create_conclusion': 'write',
  'create_evidence': 'write',
  'create_note': 'write',
  'create_person': 'write',
  'create_photo': 'write',
  'create_source': 'write',
  'delete_conclusion': 'write',
  'end_batch': 'write',
  'mark_disambiguation_relation': 'write',
  'start_batch': 'write',
  'update_album': 'write',
  'update_album_items': 'write',
  'update_collection': 'write',
  'update_collection_items': 'write',
  'update_artifact_metadata': 'write',
  'update_attachment_transcription': 'write',
  'update_attachment_translation': 'write',
  'update_conclusion': 'write',
  'update_evidence_attachments': 'write',
  'update_person_attachments': 'write',
  'update_person_metadata': 'write',
  'update_person_relations': 'write',
  'update_photo': 'write',
  'update_place_metadata': 'write',
  'update_source_attachments': 'write',
  'update_source_metadata': 'write',
  'update_source_people': 'write',
  'update_source_regions': 'write',
  'update_todo': 'write',
  'upload_attachment': 'write',
  // approve
  'approve_staged_write': 'approve',
  'bulk_approve_staged_writes': 'approve',
  'bulk_reject_staged_writes': 'approve',
  'reject_staged_write': 'approve',
  // export
  'export_gedcom_7': 'export',
  // maintenance
  'audit_blobs': 'maintenance',
  'find_unreferenced_attachments': 'maintenance',
};

/** Capabilities a role holds (spec §4). */
const ROLE_CAPS: Record<Role, ReadonlySet<Capability>> = {
  owner: new Set<Capability>(['public', 'read', 'review', 'write', 'approve', 'export', 'maintenance', 'settings', 'users', 'self', 'shares']),
  editor: new Set<Capability>(['public', 'read', 'review', 'write', 'approve', 'export', 'self']),
  viewer: new Set<Capability>(['public', 'read', 'review', 'self']),
};

/** `local` (auth off, stdio MCP, the 11.4 /mcp token): everything an owner can, except per-user ones. */
const LOCAL_CAPS = new Set<Capability>(['public', 'read', 'review', 'write', 'approve', 'export', 'maintenance', 'settings', 'users', 'shares', 'token']);

/** Does `principal` hold `capability`? (spec §4 matrix) */
export function allowed(principal: Principal | undefined, capability: Capability): boolean {
  if (capability === 'public') return true;
  if (!principal) return false;
  switch (principal.kind) {
    case 'local':
      return LOCAL_CAPS.has(capability);
    case 'user':
      return ROLE_CAPS[principal.role]?.has(capability) ?? false;
    case 'token': {
      // Tokens: only read, review, write and approve, by scope; never
      // export, self, users, shares, settings or maintenance. The scope must
      // also be within the user's CURRENT role (a second line of
      // defence behind 27.4's per-request cap).
      const roleCaps = ROLE_CAPS[principal.role];
      if (!roleCaps || !Array.isArray(principal.scopes)) return false;
      if (capability === 'token') return true;
      const s = new Set(principal.scopes);
      const byScope =
        capability === 'read' || capability === 'review' ? s.has('read') : capability === 'write' ? s.has('write') : capability === 'approve' ? s.has('approve') : false;
      return byScope && roleCaps.has(capability);
    }
    case 'share':
      return capability === 'share_read';
  }
}

/** Startup rule (app.ts onRoute): throw when a route has no entry. */
export function assertRouteListed(method: string, url: string): void {
  if (capabilityFor(method, url) === undefined) {
    throw new Error(`route ${method} ${url} has no entry in HTTP_PERMISSIONS (server/src/auth/permissions.ts)`);
  }
}

/** The capability for a matched route, or undefined when the table has no entry. HEAD follows GET. */
export function capabilityFor(method: string, pattern: string): Capability | undefined {
  const m = method === 'HEAD' ? 'GET' : method;
  const key = `${m} ${pattern}`;
  return Object.hasOwn(HTTP_PERMISSIONS, key) ? HTTP_PERMISSIONS[key] : undefined;
}

/** The capability for an MCP tool, or undefined (own properties only: `constructor` is not a tool). */
export function capabilityForTool(name: string): Capability | undefined {
  return Object.hasOwn(MCP_PERMISSIONS, name) ? MCP_PERMISSIONS[name] : undefined;
}
