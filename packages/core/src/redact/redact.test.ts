import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { git, GitError, gitErrorFrom } from '../git/exec.js';
import { clearRedactionRoots, idHash, MAX_REDACT_TEXT, redactError, redactLogValue, redactText, registerRedactionRoot, safeErrorSummary } from './index.js';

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
    // Review 35.6 — a path runs to the closing quote or the end of the line (file names hold spaces).
    expect(redactText(`open /srv/reppot-family/people/${PERSON}.md failed`)).toBe('open <data-repo>/people/…');
    expect(redactText(`open '/srv/reppot-family/people/${PERSON}.md' failed`)).toBe("open '<data-repo>/people/…' failed");
    expect(redactText('cwd /srv/reppot-family')).toBe('cwd <data-repo>');
    expect(redactText('cwd /srv/reppot-family-other')).toBe('cwd /srv/reppot-family-other');
    expect(redactText('x /srv/reppot-family/Reppot Letters.pdf')).toBe('x <data-repo>/…');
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

/** Review 35.6 — the leak paths and costs the code review found. */
describe('redactText: review 35.6', () => {
  it('file names with spaces and apostrophes never leak after the root', () => {
    registerRedactionRoot('/srv/reppot-family');
    for (const p of ['/srv/reppot-family/Family Letters/Anna Reppot 1890.pdf', "/srv/reppot-family/people/O'Brien Reppot.md", '/srv/reppot-family/attachments/anna reppot.pdf']) {
      const out = redactText(`x ${p}`);
      expect(out, p).not.toMatch(/Reppot|Brien|Letters|anna/);
    }
    // The first folder stays only when it ends there.
    expect(redactText('x /srv/reppot-family/anna reppot.md')).toBe('x <data-repo>/…');
  });

  it('keeps .git paths and state-folder files readable for operators', () => {
    registerRedactionRoot('/srv/repo');
    registerRedactionRoot('/srv/repo/.ancestry-manager-state', '<state>');
    expect(redactText("fatal: Unable to create '/srv/repo/.git/index.lock': File exists.")).toBe("fatal: Unable to create '<data-repo>/.git/index.lock': File exists.");
    expect(redactText('open /srv/repo/.ancestry-manager-state/index.db')).toBe('open <state>/index.db');
    expect(redactText(`open /srv/repo/.ancestry-manager-state/${PERSON}.json`)).toBe('open <state>/…');
  });

  it('a short root only matches as a whole path (no left-hand over-match)', () => {
    registerRedactionRoot('/data');
    expect(redactText('GET https://host/data/x and /api/data/y and /mnt/backup/data/z')).toBe('GET https://host/data/x and /api/data/y and /mnt/backup/data/z');
    expect(redactText("open '/data/people/x.md'")).toBe("open '<data-repo>/people/…'");
  });

  it.runIf(process.platform === 'darwin')('matches a root in any letter case on a case-insensitive file system', () => {
    registerRedactionRoot('/Volumes/Archive/Reppot');
    expect(redactText('open /volumes/archive/reppot/people/x.md')).toBe('open <data-repo>/people/…');
  });

  it('registers the real path of a root too (macOS /private/var, bind mounts)', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'redact-real-'));
    try {
      const { realpathSync } = await import('node:fs');
      registerRedactionRoot(dir);
      expect(redactText(`open ${realpathSync(dir)}/people/x.md`)).toBe('open <data-repo>/people/…');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('strips a YAML snippet and a JSON snippet from error text logged as a string', () => {
    const yaml = 'bad indentation of a mapping entry (3:7)\n\n 1 | ---\n 2 | name: Annelie Reppot\n 3 |   born: 1890\n-----------^';
    const out = redactText(yaml);
    expect(out).not.toContain('Reppot');
    expect(out).toContain('bad indentation of a mapping entry (3:7)');
    let json = '';
    try {
      JSON.parse('Annelie Reppot');
    } catch (e) {
      json = (e as Error).message;
    }
    expect(json).toContain('Reppot');
    expect(redactText(json)).not.toContain('Reppot');
    expect(redactText(json)).toContain('is not valid JSON');
  });

  it('git stderr: repo-relative paths are cut after their first folder, also in a message logged as a string', () => {
    const msg = [
      'git merge failed (exit 1)',
      'Auto-merging people/Anna Reppot.md',
      'CONFLICT (content): Merge conflict in people/Anna Reppot.md',
      "error: pathspec 'attachments/Reppot Letters.pdf' did not match any file(s) known to git",
      'error: The following untracked working tree files would be overwritten by merge:',
      '\tpeople/Otto Reppot.md',
      "fatal: unable to access 'https://github.com/o/r.git/': 403",
      "error: cannot lock ref 'refs/heads/ai/claude/x'",
    ].join('\n');
    const out = redactText(msg);
    expect(out).not.toContain('Reppot');
    expect(out).toContain('CONFLICT (content): …');
    expect(out).toContain("pathspec 'attachments/…'");
    expect(out).toContain('Auto-merging people/…');
    expect(out).toContain("'https://github.com/o/r.git/'");
    expect(out).toContain("'refs/heads/ai/claude/x'");
    const g = new GitError('merge', 1, null, msg.split('\n').slice(1).join('\n'));
    expect(JSON.stringify(redactError(g))).not.toContain('Reppot');
    // Outside a git error, prose with slashes stays as written.
    expect(redactText('branch ai/claude/x opened')).toBe('branch ai/claude/x opened');
  });

  it('ids: lower-case (slugs) and percent-encoded fragment ids are hashed like the canonical id', () => {
    const lower = PERSON.toLowerCase();
    expect(redactText(`ai/claude/fix-${lower}`)).toBe(`ai/claude/fix-P-#${idHash(PERSON)}`);
    expect(redactText(`${PERSON}%23${CONCLUSION}`)).toBe(`P-#${idHash(PERSON)}%23CO-#${idHash(CONCLUSION)}`);
  });

  it('a query string after a bare host is dropped', () => {
    expect(redactText('GET https://host?access_token=abc123 ok')).toBe('GET https://host?… ok');
  });

  it('auth words in prose stay readable; real values do not', () => {
    expect(redactText('token verification failed')).toBe('token verification failed');
    expect(redactText('Basic authentication required')).toBe('Basic authentication required');
    expect(redactText('Authorization: Basic dXNlcjpwYXNz')).toBe('Authorization: Basic [redacted]');
    expect(redactText('Bearer abcdefghijkl')).toBe('Bearer [redacted]');
    expect(redactText('token ghx9a8b7c6d5')).toBe('token [redacted]');
  });

  it('stays linear on long hostile input and cuts text over the limit', () => {
    registerRedactionRoot('/srv/repo');
    const slashes = `${'/a'.repeat(100_000)} ?x`;
    const alnum = `${'a'.repeat(200_000)} x`;
    const b64 = `${'QUJD/'.repeat(40_000)}`;
    const start = performance.now();
    for (const t of [slashes, alnum, b64, `git x failed (exit 1)\n${'a/ '.repeat(30_000)}'`]) redactText(t);
    expect(performance.now() - start).toBeLessThan(1500);
    const long = redactText('x'.repeat(MAX_REDACT_TEXT + 10));
    expect(long.endsWith('…[+10 chars]')).toBe(true);
  });
});

describe('GitError / safeErrorSummary: review 35.6', () => {
  it('the message never holds URL credentials or tokens; the matchers still see the stderr phrase', () => {
    const g = new GitError('fetch', 128, null, `fatal: unable to access 'https://reppot:pw123456@example.com/r.git/': Could not resolve host\n${TOKEN}`);
    expect(g.message).not.toContain('pw123456');
    expect(g.message).not.toContain(TOKEN);
    expect(g.message).toContain('Could not resolve host');
    expect(g.stderr).toContain('pw123456'); // non-enumerable, for callers that parse it
  });

  it('the subcommand is a git verb, never an argument the heuristic mistook for one', () => {
    expect(gitErrorFrom(['--git-dir', '/srv/reppot-family/.git', 'status'], { code: 1 }).subcommand).toBe('unknown');
    expect(gitErrorFrom(['-C', '/x', 'merge-base', 'a', 'b'], { code: 1 }).subcommand).toBe('merge-base');
  });

  it('summarises the fatal/error line, not a warning before it', () => {
    const g = new GitError('fetch', 128, null, "Warning: Permanently added 'github.com' to the list of known hosts.\nhint: x\nfatal: could not read from remote repository.");
    expect(safeErrorSummary(g)).toBe('git fetch failed (exit 128): fatal: could not read from remote repository.');
    expect(safeErrorSummary(new GitError('fetch', 1, null, 'warning: only this'))).toBe('git fetch failed (exit 1): warning: only this');
  });
});

describe('redactLogValue: review 35.6', () => {
  it('redacts keys, censors secret-named keys at any depth', () => {
    const v = redactLogValue({ [PERSON]: 1, a: { b: { c: { d: { private_key: 'PRIV', S3_SECRET_ACCESS_KEY: 'S3', 'x-api-key': 'K', passphrase: 'P', ok: true, has_token: false } } } } });
    const text = JSON.stringify(v);
    expect(text).not.toContain(PERSON);
    for (const s of ['PRIV', '"S3"', '"K"', '"P"']) expect(text).not.toContain(s);
    expect(text).toContain('"ok":true');
    expect(text).toContain('"has_token":false');
  });

  it('class instances without toJSON are named, never walked; breadth is bounded', () => {
    class Socket {
      server = { connections: Array.from({ length: 5 }, () => ({ remote: PERSON })) };
    }
    expect(redactLogValue({ s: new Socket(), u: new URL('https://h/p?q=Reppot') })).toEqual({ s: '[Socket]', u: 'https://h/p?…' });
    const arr = redactLogValue(Array.from({ length: 150 }, (_, i) => i)) as unknown[];
    expect(arr).toHaveLength(101);
    expect(arr[100]).toBe('[+50 more]');
    const obj = redactLogValue(Object.fromEntries(Array.from({ length: 120 }, (_, i) => [`k${i}`, i]))) as Record<string, unknown>;
    expect(Object.keys(obj)).toHaveLength(101);
    expect(obj['…']).toBe('+20 more keys');
  });
});
