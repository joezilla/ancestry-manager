import { describe, expect, it } from 'vitest';
import Fastify from 'fastify';
import type { Principal } from '@ancestry-manager/core';
import {
  assertToolWritePolicyListed,
  assertWritePolicyListed,
  decideBranchWrite,
  HTTP_WRITE_POLICY,
  isReadCapability,
  MCP_WRITE_POLICY,
  principalKey,
  WORKSPACE_DIRECT_STAGED_DETAIL,
  type PolicyAction,
  type PolicyDecision,
  type PolicyTarget,
} from './branch-write-policy.js';
import { capabilityFor, capabilityForTool, HTTP_PERMISSIONS, MCP_PERMISSIONS } from './permissions.js';
import { TOKEN_DIRECT_STAGED_DETAIL } from './direct-write-policy.js';
import { isMainOnlyRoute } from '../app.js';
import { MAIN_ONLY_TOOLS } from '../mcp-tools/register.js';

/**
 * Story 35.3 — the one branch-write policy, cell by cell. Invented names only.
 *
 * Codes: A allow · D direct · S staged instead of direct · F capability refused (403)
 * · R read_only_ref (409) · N not_your_branch (403) · W workspace_only (403)
 * · I invalid_branch (400, a branch action on main) · T a write-only token deleting (403).
 */

const acct = (userId: string, username: string, role: 'owner' | 'editor' | 'viewer', workspace?: string) => ({
  userId,
  username,
  role,
  commitEmail: `${username}@example.test`,
  displayName: username,
  ...(workspace ? { workspace } : {}),
});

const PRINCIPALS: Record<string, Principal | undefined> = {
  'session owner': { kind: 'user', ...acct('U-O', 'olive', 'owner') },
  'session editor': { kind: 'user', ...acct('U-E', 'eddie', 'editor') },
  'session viewer': { kind: 'user', ...acct('U-V', 'vera', 'viewer') },
  'workspace user': { kind: 'user', ...acct('U-A', 'anna', 'editor', 'work/anna/main') },
  'token write-only': { kind: 'token', tokenId: 'TK-W', tokenName: 'Claude', scopes: ['read', 'write'], ...acct('U-E', 'eddie', 'editor') },
  'token with approve': { kind: 'token', tokenId: 'TK-A', tokenName: 'Claude', scopes: ['read', 'write', 'approve'], ...acct('U-E', 'eddie', 'editor') },
  'MCP agent (stdio)': { kind: 'local' },
  'share link': { kind: 'share', shareId: 'SH-1', scope: { kind: 'tree' } } as unknown as Principal,
  'local mode': undefined,
};

const usernameOf = (p: Principal | undefined) => (p && (p.kind === 'user' || p.kind === 'token') ? p.username : 'nobody');
/** Someone else's open commit, with a look-alike name (another token called "Claude"). */
const OTHER = { opened_by_id: 'token:TK-OTHER', opened_by: 'Claude', open_commit: 'abc1234' };

const TARGETS: Record<string, (p: Principal | undefined) => PolicyTarget> = {
  main: () => ({ name: 'main' }),
  'own ai/': (p) => ({ name: 'ai/claude/letters', meta: { opened_by_id: principalKey(p), opened_by: 'Claude', open_commit: 'abc1234' } }),
  "other's ai/": () => ({ name: 'ai/claude/census', meta: OTHER }),
  'own work/': (p) => ({ name: `work/${usernameOf(p)}/main` }),
  "other's work/": () => ({ name: 'work/zora/main' }),
  'hypo/': () => ({ name: 'hypo/born-in-bremen', meta: OTHER }),
  plain: () => ({ name: 'notes', meta: OTHER }),
  'snap/': () => ({ name: 'snap/before', readOnly: true }),
};

const ACTIONS: PolicyAction[] = ['write', 'approve', 'merge', 'discard', 'update', 'delete'];

// principal → target → codes for [write, approve, merge, discard, update-from-main, delete]
const OWNER_LIKE = { main: 'AAIIIA', 'own ai/': 'AAAAAA', "other's ai/": 'AAAAAA', 'own work/': 'AAAAAA', "other's work/": 'AAAAAA', 'hypo/': 'AAAAAA', plain: 'AAAAAA', 'snap/': 'RRRRRR' };
const NOTHING = Object.fromEntries(Object.keys(TARGETS).map((t) => [t, 'FFFFFF']));
const EXPECTED: Record<string, Record<string, string>> = {
  'session owner': OWNER_LIKE,
  'session editor': { main: 'AAIIIA', 'own ai/': 'AAAAAA', "other's ai/": 'AAAAAA', 'own work/': 'AANAAA', "other's work/": 'NNNNNN', 'hypo/': 'AAAAAA', plain: 'AAAAAA', 'snap/': 'RRRRRR' },
  'session viewer': NOTHING,
  'workspace user': { main: 'AWIIIW', 'own ai/': 'AAWAAA', "other's ai/": 'NNWNNN', 'own work/': 'AAWAAA', "other's work/": 'NNWNNN', 'hypo/': 'AAWNNA', plain: 'AAWNNA', 'snap/': 'RRRRRR' },
  'token write-only': { main: 'AFFIIT', 'own ai/': 'AFFAAT', "other's ai/": 'NFFNNN', 'own work/': 'AFFAAT', "other's work/": 'NFFNNN', 'hypo/': 'AFFNNT', plain: 'AFFNNT', 'snap/': 'RFFRRR' },
  'token with approve': { main: 'AAIIIA', 'own ai/': 'AAAAAA', "other's ai/": 'AAAAAA', 'own work/': 'AANAAA', "other's work/": 'NNNNNN', 'hypo/': 'AAAAAA', plain: 'AAAAAA', 'snap/': 'RRRRRR' },
  'MCP agent (stdio)': OWNER_LIKE,
  'share link': NOTHING,
  'local mode': OWNER_LIKE,
};

function code(d: PolicyDecision): string {
  if (d.outcome === 'allow') return 'A';
  if (d.outcome === 'direct') return 'D';
  if (d.outcome === 'stage') return 'S';
  const pd = d.problem as { status: number; code?: string; detail?: string };
  if (pd.code === 'read_only_ref') return 'R';
  if (pd.code === 'not_your_branch') return 'N';
  if (pd.code === 'workspace_only') return 'W';
  if (pd.code === 'invalid_branch') return 'I';
  if (pd.status === 403 && /can't delete records/.test(pd.detail ?? '')) return 'T';
  if (pd.status === 403 && /^not allowed/.test(pd.detail ?? '')) return 'F';
  return `?${pd.status}`;
}

describe('branch-write policy (Story 35.3): principals × refs × actions', () => {
  for (const [who, principal] of Object.entries(PRINCIPALS)) {
    it(who, () => {
      const got: Record<string, string> = {};
      for (const [t, target] of Object.entries(TARGETS)) {
        got[t] = ACTIONS.map((action) => code(decideBranchWrite({ principal, target: target(principal), action, main: 'stage', requestId: 'r' }))).join('');
      }
      expect(got).toEqual(EXPECTED[who]);
    });
  }

  it('on main: direct_execute applies for whoever may change main directly, else it is staged or refused', () => {
    const direct = (who: string, main: 'stage' | 'direct' | 'support' = 'stage', wantsDirect = true) =>
      code(decideBranchWrite({ principal: PRINCIPALS[who], target: { name: 'main' }, action: 'write', main, wantsDirect, requestId: 'r' }));
    expect(direct('session owner')).toBe('D');
    expect(direct('session editor')).toBe('D');
    expect(direct('local mode')).toBe('D');
    expect(direct('token with approve')).toBe('D');
    expect(direct('token write-only')).toBe('S'); // 35.2
    expect(direct('workspace user')).toBe('W'); // 29.9: a session's direct write on main
    expect(direct('session viewer')).toBe('F');
    expect(direct('share link')).toBe('F');
    // a workspace user's token (deferred from 35.2): staged, as over MCP
    const wsToken: Principal = { kind: 'token', tokenId: 'TK-WS', tokenName: 'Claude', scopes: ['read', 'write', 'approve'], ...acct('U-A', 'anna', 'editor', 'work/anna/main') };
    const d = decideBranchWrite({ principal: wsToken, target: { name: 'main' }, action: 'write', main: 'stage', wantsDirect: true, requestId: 'r' });
    expect(d).toEqual({ outcome: 'stage', detail: WORKSPACE_DIRECT_STAGED_DETAIL });
    expect(decideBranchWrite({ principal: PRINCIPALS['token write-only'], target: { name: 'main' }, action: 'write', main: 'stage', wantsDirect: true, requestId: 'r' })).toEqual({ outcome: 'stage', detail: TOKEN_DIRECT_STAGED_DETAIL });
    // writes that change main at once (to-dos, saved views) and ones that change no record (uploads, batches)
    expect(direct('workspace user', 'direct', false)).toBe('W');
    expect(direct('workspace user', 'support', false)).toBe('A');
    expect(direct('token write-only', 'direct', false)).toBe('A');
    // on a branch, a write-only token's direct call takes the pipeline (applied there), an approver's applies directly
    const onBranch = (who: string) => code(decideBranchWrite({ principal: PRINCIPALS[who], target: TARGETS['own ai/']!(PRINCIPALS[who]), action: 'write', wantsDirect: true, requestId: 'r' }));
    expect(onBranch('token write-only')).toBe('A');
    expect(onBranch('token with approve')).toBe('D');
  });

  it('ai/ ownership: opened_by_id decides; opened_by only without it; the ai/<principal>/ prefix only without an open commit', () => {
    const t = PRINCIPALS['token write-only'];
    const w = (meta: PolicyTarget['meta'], name = 'ai/claude/letters') => code(decideBranchWrite({ principal: t, target: { name, meta }, action: 'write', requestId: 'r' }));
    expect(w({ opened_by_id: 'token:TK-W', opened_by: 'Someone', open_commit: 'a' })).toBe('A');
    expect(w({ opened_by_id: 'token:TK-OTHER', opened_by: 'Claude', open_commit: 'a' })).toBe('N');
    expect(w({ opened_by_id: null, opened_by: 'Claude', open_commit: 'a' })).toBe('A');
    expect(w({ opened_by_id: null, opened_by: null, open_commit: null })).toBe('A');
    expect(w({ opened_by_id: null, opened_by: null, open_commit: null }, 'ai/someone-else/x')).toBe('N');
    expect(w(null, 'ai/someone-else/x')).toBe('N');
  });

  it('refusal titles and shapes match the earlier checks', () => {
    const d = decideBranchWrite({ principal: PRINCIPALS['workspace user'], target: { name: 'notes' }, action: 'merge', requestId: 'r', title: 'Not merged' });
    expect(d).toMatchObject({ outcome: 'refuse', problem: { status: 403, code: 'workspace_only', title: 'Not merged' } });
    const own = decideBranchWrite({ principal: PRINCIPALS['session editor'], target: { name: 'work/eddie/main' }, action: 'merge', requestId: 'r' });
    expect(own).toMatchObject({ outcome: 'refuse', problem: { status: 403, code: 'not_your_branch', detail: expect.stringMatching(/your own workspace; the owner reviews and merges it/) } });
    const ro = decideBranchWrite({ principal: undefined, target: { name: 'snap/x', readOnly: true }, action: 'write', requestId: 'r' });
    expect(ro).toMatchObject({ outcome: 'refuse', problem: { status: 409, code: 'read_only_ref', title: 'Read-only', detail: 'read_only_ref: snap/x can be read, not changed' } });
  });
});

describe('branch-write policy tables (Story 35.3): every write goes through it', () => {
  it('every route that is not a read has an entry; ref entries are exactly the routes on the request’s ref', () => {
    const missing: string[] = [];
    const wrongScope: string[] = [];
    for (const [key, cap] of Object.entries(HTTP_PERMISSIONS)) {
      if (isReadCapability(cap)) continue;
      const entry = HTTP_WRITE_POLICY[key];
      if (!entry) {
        missing.push(key);
        continue;
      }
      const pattern = key.split(' ')[1]!;
      const onRef = pattern.startsWith('/api/') && !isMainOnlyRoute(pattern);
      if (onRef !== (entry.scope === 'ref')) wrongScope.push(`${key}: ${entry.scope}`);
    }
    expect(missing).toEqual([]);
    expect(wrongScope).toEqual([]);
    expect(Object.keys(HTTP_WRITE_POLICY).filter((k) => !Object.hasOwn(HTTP_PERMISSIONS, k) || isReadCapability(HTTP_PERMISSIONS[k])), 'entries for no write route').toEqual([]);
  });

  it('every MCP tool that is not a read has an entry; ref entries are exactly the tools on the call’s ref', () => {
    const missing: string[] = [];
    const wrongScope: string[] = [];
    for (const [tool, cap] of Object.entries(MCP_PERMISSIONS)) {
      if (isReadCapability(cap)) continue;
      const entry = MCP_WRITE_POLICY[tool];
      if (!entry) {
        missing.push(tool);
        continue;
      }
      if (MAIN_ONLY_TOOLS.has(tool) === (entry.scope === 'ref')) wrongScope.push(`${tool}: ${entry.scope}`);
    }
    expect(missing).toEqual([]);
    expect(wrongScope).toEqual([]);
    expect(Object.keys(MCP_WRITE_POLICY).filter((k) => !Object.hasOwn(MCP_PERMISSIONS, k) || isReadCapability(MCP_PERMISSIONS[k])), 'entries for no write tool').toEqual([]);
  });

  it('a write route or tool with no entry stops the server at startup (deny by default)', async () => {
    const bare = Fastify();
    bare.addHook('onRoute', (r) => assertWritePolicyListed(String(r.method), r.url, 'write'));
    expect(() => bare.post('/api/not_in_the_table', async () => ({}))).toThrow(/has no entry in HTTP_WRITE_POLICY/);
    await bare.close();
    expect(() => assertWritePolicyListed('GET', '/api/anything', 'read')).not.toThrow();
    expect(() => assertToolWritePolicyListed('not_a_tool', 'write')).toThrow(/has no entry in MCP_WRITE_POLICY/);
    expect(() => assertToolWritePolicyListed('search', capabilityForTool('search'))).not.toThrow();
    expect(capabilityFor('POST', '/api/todos')).toBe('write');
  });
});
