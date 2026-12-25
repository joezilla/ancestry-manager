import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildStagingBody, git, gitInit, serializeStagingFile } from '@ancestry-manager/core';
import { main } from './archive.js';

/** Story 26.9 — `staging:archive` prints counts only and honours --dry-run. */
describe('staging:archive CLI', () => {
  let repo: string;
  const out: string[] = [];
  beforeEach(async () => {
    repo = await mkdtemp(path.join(tmpdir(), 'ancestry-staging-archive-cli-'));
    await gitInit(repo);
    const dir = path.join(repo, 'staging', 'batch-x');
    await mkdir(dir, { recursive: true });
    const id = '01ARZ3NDEKTSV4RRFFQ69G5FAV';
    await writeFile(
      path.join(dir, `${id}.md`),
      serializeStagingFile(
        {
          request_id: id,
          batch_id: 'batch-x',
          status: 'approved',
          proposed_by: { kind: 'agent', model: 'm', version: 'v', prompt_template_id: 'p' },
          proposed_at: '2026-01-01T00:00:00.000Z',
          target_entity: null,
          operation: 'create_note',
          payload: { secret_name: 'Private Person' },
          human_decision: 'approve',
          human_reasoning: 'private reasoning',
          updated: '2026-01-01T00:00:00.000Z',
          updated_by: { kind: 'human' },
        },
        buildStagingBody(),
      ),
    );
    await git(repo, ['add', '-A']);
    await git(repo, ['-c', 'user.name=T', '-c', 'user.email=t@example.com', 'commit', '-qm', 'seed']);
    out.length = 0;
    vi.spyOn(process.stdout, 'write').mockImplementation((s) => (out.push(String(s)), true));
    vi.spyOn(process.stderr, 'write').mockImplementation((s) => (out.push(String(s)), true));
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await rm(repo, { recursive: true, force: true });
  });

  it('dry run counts and changes nothing; the real run archives; output has no names, ids or reasoning', async () => {
    await main(['--repo', repo, '--dry-run']);
    expect(JSON.parse(out.find((s) => s.startsWith('{'))!)).toEqual({ dry_run: true, archived: 1, kept_open: 0, unreadable_kept: 0 });
    expect(await readdir(path.join(repo, 'staging'))).toEqual(['batch-x']);
    out.length = 0;
    await git(repo, ['config', 'user.name', 'T']);
    await git(repo, ['config', 'user.email', 't@example.com']);
    await main(['--repo', repo]);
    const json = JSON.parse(out.find((s) => s.startsWith('{'))!) as { archived: number; commit_sha?: string };
    expect(json.archived).toBe(1);
    expect(json.commit_sha).toMatch(/^[0-9a-f]{40}$/);
    expect(await readdir(path.join(repo, 'staging'))).toEqual([]);
    const all = out.join('');
    expect(all).not.toMatch(/Private Person|private reasoning|01ARZ3NDEKTSV4RRFFQ69G5FAV|batch-x/);
  });

  it('refuses while a live server holds the data repo lock (dry run still allowed)', async () => {
    await mkdir(path.join(repo, '.ancestry-manager-state'), { recursive: true });
    await writeFile(path.join(repo, '.ancestry-manager-state', 'server.lock'), String(process.pid));
    const prevExit = process.exitCode;
    await main(['--repo', repo]);
    expect(process.exitCode).toBe(1);
    process.exitCode = prevExit;
    expect(out.join('')).toMatch(/\[staging\] the server is running on this data repo/);
    expect(await readdir(path.join(repo, 'staging'))).toEqual(['batch-x']);
    out.length = 0;
    await main(['--repo', repo, '--dry-run']);
    expect(JSON.parse(out.find((s) => s.startsWith('{'))!)).toMatchObject({ dry_run: true, archived: 1 });
  });
});
