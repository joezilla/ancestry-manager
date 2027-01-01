import { describe, expect, it } from 'vitest';
import type { Principal } from '@ancestry-manager/core';
import { actingHumanProvenance, outsideRequest, runAs, runWithWriteProvenance } from './acting.js';
import { mayWriteMainDirectly, runAsTokenWrite, tokenDeleteRefusal, tokenWriteProvenance } from './direct-write-policy.js';

/** Review 35.2 — the one place the token direct-write rule lives. Invented names only. */
const who = { userId: 'U-1', username: 'eddie', role: 'editor' as const, commitEmail: 'eddie@example.test', displayName: 'Eddie Editor' };
const token = (scopes: Array<'read' | 'write' | 'approve'>): Principal => ({ kind: 'token', tokenId: 'TK-1', tokenName: 'agent', scopes, ...who });
const user: Principal = { kind: 'user', ...who };
const AGENT = { model: 'claude-test', version: '1', prompt_template_id: 'p' };

describe('direct-write policy (Story 35.2 + review)', () => {
  it('may write main directly: a person and local mode; a token only with approve; nobody else (allow-list)', () => {
    expect(mayWriteMainDirectly(user)).toBe(true);
    expect(mayWriteMainDirectly({ kind: 'local' })).toBe(true);
    expect(mayWriteMainDirectly(token(['read', 'write', 'approve']))).toBe(true);
    expect(mayWriteMainDirectly(token(['read', 'write']))).toBe(false);
    expect(mayWriteMainDirectly({ kind: 'share', shareId: 'SH-1', scope: { kind: 'tree' } } as unknown as Principal)).toBe(false);
    expect(mayWriteMainDirectly(undefined)).toBe(false);
    expect(mayWriteMainDirectly(null)).toBe(false);
  });

  it('a token’s provenance: its agent envelope plus user; the token’s own for none or the human-ui shim', () => {
    const t = token(['read', 'write']);
    expect(tokenWriteProvenance(AGENT, t)).toEqual({ kind: 'agent', ...AGENT, user: 'eddie' });
    expect(tokenWriteProvenance(null, t)).toEqual({ kind: 'agent', model: 'personal-token', version: '1', prompt_template_id: 'personal-token-v1', user: 'eddie' });
    expect(tokenWriteProvenance({ model: 'human-ui', version: '1', prompt_template_id: 'web' }, t).model).toBe('personal-token');
  });

  it('inside a token’s request actingHumanProvenance answers the token, a fresh object each time; a person’s stays human', () => {
    const t = token(['read', 'write']);
    runAs(t, () =>
      runAsTokenWrite(t, AGENT, 'r1', () => {
        const a = actingHumanProvenance();
        const b = actingHumanProvenance();
        expect(a).toEqual({ kind: 'agent', ...AGENT, user: 'eddie' });
        expect(a).not.toBe(b);
      }),
    );
    runAs(t, () => runAsTokenWrite(t, { model: 'x' }, 'r2', () => expect(actingHumanProvenance()).toMatchObject({ model: 'personal-token' })));
    runAs(user, () => runAsTokenWrite(user, AGENT, 'r3', () => expect(actingHumanProvenance()).toEqual({ kind: 'human', user: 'eddie' })));
  });

  it('work queued outside the request (outsideRequest) is not the token’s', () => {
    runWithWriteProvenance({ kind: 'agent', ...AGENT }, () => {
      expect(actingHumanProvenance().kind).toBe('agent');
      expect(outsideRequest(() => actingHumanProvenance())).toEqual({ kind: 'human' });
    });
  });

  it('deleting records needs approve for a token; saved views and smart groups, sessions and other methods are not refused', () => {
    const w = token(['read', 'write']);
    const refused = tokenDeleteRefusal(w, 'DELETE', '/api/albums/:id', 'write', 'r');
    expect(refused).toMatchObject({ status: 403, detail: expect.stringMatching(/can't approve, so it can't delete records/) });
    expect(tokenDeleteRefusal(w, 'DELETE', '/api/photos/:id', 'write', 'r')?.status).toBe(403);
    expect(tokenDeleteRefusal(w, 'DELETE', '/api/collections/:id', 'write', 'r')?.status).toBe(403);
    expect(tokenDeleteRefusal(w, 'DELETE', '/api/saved_views/:id', 'write', 'r')).toBeNull();
    expect(tokenDeleteRefusal(w, 'DELETE', '/api/smart_groups/:id', 'write', 'r')).toBeNull();
    expect(tokenDeleteRefusal(w, 'POST', '/api/todos', 'write', 'r')).toBeNull();
    expect(tokenDeleteRefusal(token(['read', 'write', 'approve']), 'DELETE', '/api/albums/:id', 'write', 'r')).toBeNull();
    expect(tokenDeleteRefusal(user, 'DELETE', '/api/albums/:id', 'write', 'r')).toBeNull();
  });
});
