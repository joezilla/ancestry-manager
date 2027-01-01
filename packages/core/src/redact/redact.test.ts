import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { git, GitError, gitErrorFrom } from '../git/exec.js';
import { isBranchNameShape } from '../git/branches.js';
import { clearRedactionRoots, idHash, redactError, redactLogValue, redactText, registerRedactionRoot, safeErrorSummary } from './index.js';

const PERSON = 'P-01JABCDEFGHJKMNPQRSTVWXYZ0';
const ARTIFACT = 'AR-01JABCDEFGHJKMNPQRSTVWXYZ1';
const LEGACY_ARTIFACT = 'A-01JABCDEFGHJKMNPQRSTVWXYZ2';
const CONCLUSION = 'CO-01JABCDEFGHJKMNPQRSTVWXYZ3';
const TOKEN = 'amt_' + 'x'.repeat(43);

afterEach(() => clearRedactionRoots());

describe('redactText (Story 35.6)', () => {
  it('replaces record ids with the prefix and a stable hash', () => {
    const out = redactText(`read people/${PERSON}.md and ${ARTIFACT}, ${LEGACY_ARTIFACT}; fact ${PERSON}#${CONCLUSION}`);
    for (const id of [PERSON, ARTIFACT, LEGACY_ARTIFACT, CONCLUSION]) expect(out).not.toContain(id);
    expect(out).toContain(`P-#${idHash(PERSON)}`);
    expect(out).toContain(`AR-#${idHash(ARTIFACT)}`);
    expect(out).toContain(`A-#${idHash(LEGACY_ARTIFACT)}`);
    expect(redactText(PERSON)).toBe(redactText(PERSON));
  });

  it('leaves request ids (bare ULIDs), batch ids and short words alone', () => {
    expect(redactText('request 01JABCDEFGHJKMNPQRSTVWXYZ0')).toBe('request 01JABCDEFGHJKMNPQRSTVWXYZ0');
    expect(redactText('batch-01JABCDEFGHJKMNPQRSTVWXYZ0')).toBe('batch-01JABCDEFGHJKMNPQRSTVWXYZ0');
    expect(redactText('P-1 is not an id')).toBe('P-1 is not an id');
  });

  it('removes URL credentials and tokens', () => {
    const out = redactText(`fatal: https://reppot:s3cretpw@github.com/x/y.git; Authorization: Bearer abcdefghijkl; ${TOKEN}; ghp_${'a'.repeat(36)}`);
    expect(out).not.toContain('s3cretpw');
    expect(out).not.toContain('reppot:');
    expect(out).toContain('https://[redacted]@github.com/x/y.git');
    expect(out).not.toContain('abcdefghijkl');
    expect(out).not.toContain(TOKEN);
    expect(out).not.toContain('ghp_aaaa');
  });

  it('drops query strings after a path or URL', () => {
    expect(redactText('in the "/api/search?q=Anna%20Reppot&branch=x" (GET) route')).toBe('in the "/api/search?…" (GET) route');
    expect(redactText('GET https://example.com/a?b=c done')).toBe('GET https://example.com/a?… done');
    expect(redactText('is it? yes')).toBe('is it? yes');
  });

  it('prints paths under a registered root as <data-repo>/<folder>/…', () => {
    registerRedactionRoot('/srv/reppot-family');
    expect(redactText(`open /srv/reppot-family/people/${PERSON}.md failed`)).toBe('open <data-repo>/people/… failed');
    expect(redactText('cwd /srv/reppot-family')).toBe('cwd <data-repo>');
    expect(redactText('cwd /srv/reppot-family-other')).toBe('cwd /srv/reppot-family-other');
    expect(redactText('x /srv/reppot-family/Reppot Letters.pdf')).not.toContain('Reppot Letters');
  });
});

describe('GitError (Story 35.6)', () => {
  let dir: string | null = null;
  afterEach(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
    dir = null;
  });

  it('a failed git command never carries its argv; stderr stays for matchers', async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'redact-git-'));
    await git(dir, ['init', '-q']);
    const err = await git(dir, ['-c', 'user.name=Anna Reppot', 'commit', '-m', `Add Anna Reppot ${PERSON}`]).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(GitError);
    const g = err as GitError;
    expect(g.subcommand).toBe('commit');
    expect(g.exitCode).toBe(1);
    expect(g.message).toMatch(/^git commit failed \(exit 1\)/);
    expect(g.message).not.toContain('Reppot');
    expect(g.message).not.toContain(PERSON);
    const logged = JSON.stringify(redactError(g));
    expect(logged).not.toContain('Reppot');
    expect(logged).toContain('"code":"git_failed"');
    expect(Object.keys(g)).not.toContain('stderr');
  });

  it('reports a signal (the network timeout matcher looks for SIGTERM)', () => {
    const g = gitErrorFrom(['fetch', 'https://u:p@example.com/r.git'], { code: null, signal: 'SIGTERM', stderr: '', message: 'Command failed: git fetch https://u:p@example.com/r.git' });
    expect(g.message).toBe('git fetch failed (exit ?, signal SIGTERM)');
  });

  it('keeps a spawn failure cause (no command line in it)', () => {
    const g = gitErrorFrom(['status'], { code: 'ENOENT', message: 'spawn git ENOENT' });
    expect(g.message).toContain('ENOENT: spawn git ENOENT');
  });

  it('safeErrorSummary: one redacted line', () => {
    const g = new GitError('push', 128, null, `fatal: unable to access 'https://reppot:pw123456@github.com/x.git/': 403\nmore ${PERSON}`);
    const s = safeErrorSummary(g);
    expect(s).toBe("git push failed (exit 128): fatal: unable to access 'https://[redacted]@github.com/x.git/': 403");
    expect(safeErrorSummary(new Error(`no ${PERSON}\nsecond`))).toBe(`no P-#${idHash(PERSON)}`);
  });
});

describe('redactError / redactLogValue (Story 35.6)', () => {
  it('redacts message, stack and cause; drops other fields', () => {
    const e = Object.assign(new Error(`could not read ${PERSON}`, { cause: new Error(TOKEN) }), { code: 'ENOENT', body: 'Anna Reppot' });
    const r = redactError(e);
    const text = JSON.stringify(r);
    expect(text).not.toContain(PERSON);
    expect(text).not.toContain(TOKEN);
    expect(text).not.toContain('Anna Reppot');
    expect(r.code).toBe('ENOENT');
  });

  it('keeps only the reason and position of a YAML error (its message quotes the file)', async () => {
    const { parseFrontmatter } = await import('../canonical-store/parse-frontmatter.js');
    let caught: unknown;
    try {
      parseFrontmatter('---\nname: x\n  bad: [Anna Reppot\n---\nbody\n');
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(Error);
    expect((caught as Error).message).toContain('Reppot'); // js-yaml quotes the file…
    const r = redactError(caught);
    expect(JSON.stringify(r)).not.toContain('Reppot'); // …the log never does
    expect(String(r.message)).toMatch(/^YAML: .+\(line \d+, column \d+\)$/);
    expect(safeErrorSummary(caught)).not.toContain('Reppot');
  });

  it('walks objects, arrays and errors; survives cycles', () => {
    const o: Record<string, unknown> = { id: PERSON, list: [ARTIFACT, 3, null], err: new Error(PERSON), buf: Buffer.from('Anna Reppot') };
    o.self = o;
    const r = JSON.stringify(redactLogValue(o));
    expect(r).not.toContain(PERSON);
    expect(r).not.toContain(ARTIFACT);
    expect(r).not.toContain('Anna Reppot');
    expect(r).toContain('[circular]');
  });
});

describe('isBranchNameShape (Story 35.6, I-16)', () => {
  it.each(['dev', 'ai/claude/find-reppot-letters', 'work/anna/x', 'hypo/two-annas', 'feature_1.2'])('accepts %s', (n) => {
    expect(isBranchNameShape(n)).toBe(true);
  });
  it.each(['', 'main~1', 'HEAD^', 'a..b', 'x@{1}', '@', '-x', '/x', '.x', 'x/', 'x.', 'a//b', 'a/.b', 'x.lock', 'a b', 'a:b', 'a?', 'a*', 'a[', 'a\\b', 'x'.repeat(101), 'a\tb'])('refuses %j', (n) => {
    expect(isBranchNameShape(n)).toBe(false);
  });
  it('refuses non-strings', () => {
    expect(isBranchNameShape(undefined)).toBe(false);
    expect(isBranchNameShape(3)).toBe(false);
  });
});
