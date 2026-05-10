import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { newRequestId } from '../ids/index.js';
import {
  formatCommitMessage,
  git,
  gitAdd,
  gitCommit,
  gitInit,
  gitLog,
  gitResetHard,
  gitRevert,
  gitStatus,
} from './index.js';

const TEST_IDENTITY = { name: 'Test User', email: 'test@example.com' };

describe('git exec helper', () => {
  it('git rejects non-zero exit with stderr context', async () => {
    const empty = await mkdtemp(path.join(tmpdir(), 'ancestry-git-empty-'));
    try {
      // Running rev-parse outside a git repo fails.
      await expect(git(empty, ['rev-parse', '--git-dir'])).rejects.toThrow(/git rev-parse/);
    } finally {
      await rm(empty, { recursive: true, force: true });
    }
  });
});

describe('formatCommitMessage', () => {
  it('formats a human-originated single-line commit', () => {
    const msg = formatCommitMessage({
      operation: 'create_person',
      scope: 'person',
      summary: 'Add Otto Reppot',
      requestId: '01HX5K3J9P0E2VKQ8M2NWNZA0X',
      provenance: { kind: 'human' },
    });
    const lines = msg.split('\n');
    expect(lines[0]).toBe('create_person(person): Add Otto Reppot');
    expect(lines[1]).toBe('');
    expect(lines).toContain('request_id: 01HX5K3J9P0E2VKQ8M2NWNZA0X');
    expect(lines).toContain('provenance: human');
  });

  it('formats an agent-originated commit with full provenance', () => {
    const msg = formatCommitMessage({
      operation: 'create_evidence',
      summary: 'AI peer proposes obituary evidence',
      requestId: '01HX5K3J9P0E2VKQ8M2NWNZA0X',
      batchId: '01HX5K3J9P0E2VKQ8M2NWNZA1Y',
      provenance: {
        kind: 'agent',
        model: 'claude-sonnet-4-7',
        version: '2026-04-30',
        prompt_template_id: 'research-v1',
      },
      reasoning: 'Found newspaper obituary matching subject + date range.',
    });
    expect(msg).toContain('create_evidence: AI peer proposes obituary evidence');
    expect(msg).toContain('batch_id: 01HX5K3J9P0E2VKQ8M2NWNZA1Y');
    expect(msg).toContain('provenance: agent:claude-sonnet-4-7@2026-04-30/research-v1');
    expect(msg).toContain('reasoning: |');
    expect(msg).toContain('  Found newspaper obituary matching subject + date range.');
  });

  it('omits batch_id and reasoning when absent', () => {
    const msg = formatCommitMessage({
      operation: 'op',
      summary: 'summary',
      requestId: 'rid',
      provenance: { kind: 'human' },
    });
    expect(msg).not.toContain('batch_id:');
    expect(msg).not.toContain('reasoning:');
  });

  it('handles multi-line reasoning notes', () => {
    const msg = formatCommitMessage({
      operation: 'op',
      summary: 'summary',
      requestId: 'rid',
      provenance: { kind: 'human' },
      reasoning: 'First line.\nSecond line.\nThird line.',
    });
    expect(msg).toContain('  First line.');
    expect(msg).toContain('  Second line.');
    expect(msg).toContain('  Third line.');
  });
});

describe('git operations against real ephemeral repo', () => {
  let repo: string;

  beforeEach(async () => {
    repo = await mkdtemp(path.join(tmpdir(), 'ancestry-git-'));
  });

  afterEach(async () => {
    await rm(repo, { recursive: true, force: true });
  });

  it('gitInit initializes a repository with main branch', async () => {
    await gitInit(repo);
    const branch = await git(repo, ['symbolic-ref', '--short', 'HEAD']);
    expect(branch).toBe('main');
  });

  it('gitInit is idempotent', async () => {
    await gitInit(repo);
    await gitInit(repo); // second call must not throw
  });

  it('gitAdd + gitCommit + gitLog round-trips a structured message', async () => {
    await gitInit(repo);
    await writeFile(path.join(repo, 'hello.md'), '# Hello\n', 'utf8');
    await gitAdd(repo, ['hello.md']);
    const sha = await gitCommit(
      repo,
      {
        operation: 'create_person',
        scope: 'person',
        summary: 'first commit',
        requestId: newRequestId(),
        provenance: { kind: 'human' },
        reasoning: 'Initial test commit.',
      },
      TEST_IDENTITY,
    );
    expect(sha).toMatch(/^[0-9a-f]{40}$/);

    const entries = await gitLog(repo, { limit: 5 });
    expect(entries).toHaveLength(1);
    expect(entries[0].sha).toBe(sha);
    expect(entries[0].subject).toBe('create_person(person): first commit');
    expect(entries[0].parsedMeta.provenance).toBe('human');
    expect(entries[0].parsedMeta.reasoning).toBe('Initial test commit.');
  });

  it('gitLog parses agent provenance from real commits', async () => {
    await gitInit(repo);
    await writeFile(path.join(repo, 'agent-commit.md'), 'staged write\n', 'utf8');
    await gitAdd(repo, ['agent-commit.md']);
    const reqId = newRequestId();
    await gitCommit(
      repo,
      {
        operation: 'create_evidence',
        summary: 'staged AI-peer write',
        requestId: reqId,
        batchId: 'batch-2026-09-15-reppots',
        provenance: {
          kind: 'agent',
          model: 'claude-sonnet-4-7',
          version: '2026-04-30',
          prompt_template_id: 'research-v1',
        },
        reasoning: 'Recovered from Ancestry browser extraction.',
      },
      TEST_IDENTITY,
    );
    const entries = await gitLog(repo);
    expect(entries[0].parsedMeta.requestId).toBe(reqId);
    expect(entries[0].parsedMeta.batchId).toBe('batch-2026-09-15-reppots');
    expect(entries[0].parsedMeta.provenance).toBe(
      'agent:claude-sonnet-4-7@2026-04-30/research-v1',
    );
    expect(entries[0].parsedMeta.reasoning).toBe('Recovered from Ancestry browser extraction.');
  });

  it('gitStatus returns empty after a clean commit', async () => {
    await gitInit(repo);
    await writeFile(path.join(repo, 'clean.md'), 'clean\n', 'utf8');
    await gitAdd(repo, ['clean.md']);
    await gitCommit(
      repo,
      {
        operation: 'op',
        summary: 'commit',
        requestId: newRequestId(),
        provenance: { kind: 'human' },
      },
      TEST_IDENTITY,
    );
    expect(await gitStatus(repo)).toEqual([]);
  });

  it('gitStatus reports staged + unstaged changes', async () => {
    await gitInit(repo);
    await writeFile(path.join(repo, 'a.md'), 'a\n', 'utf8');
    await gitAdd(repo, ['a.md']);
    await gitCommit(
      repo,
      {
        operation: 'op',
        summary: 'commit',
        requestId: newRequestId(),
        provenance: { kind: 'human' },
      },
      TEST_IDENTITY,
    );
    // Now modify without committing
    await writeFile(path.join(repo, 'a.md'), 'a modified\n', 'utf8');
    await writeFile(path.join(repo, 'b.md'), 'new\n', 'utf8');
    const status = await gitStatus(repo);
    const paths = status.map((e) => e.path).sort();
    expect(paths).toContain('a.md');
    expect(paths).toContain('b.md');
  });

  it('gitResetHard discards uncommitted changes', async () => {
    await gitInit(repo);
    await writeFile(path.join(repo, 'a.md'), 'original\n', 'utf8');
    await gitAdd(repo, ['a.md']);
    await gitCommit(
      repo,
      {
        operation: 'op',
        summary: 'commit',
        requestId: newRequestId(),
        provenance: { kind: 'human' },
      },
      TEST_IDENTITY,
    );
    await writeFile(path.join(repo, 'a.md'), 'modified\n', 'utf8');
    expect(await gitStatus(repo)).not.toEqual([]);
    await gitResetHard(repo);
    expect(await gitStatus(repo)).toEqual([]);
    const { readFile } = await import('node:fs/promises');
    const content = await readFile(path.join(repo, 'a.md'), 'utf8');
    expect(content).toBe('original\n');
  });

  it('gitRevert creates a new commit reverting the original', async () => {
    await gitInit(repo);
    await writeFile(path.join(repo, 'orig.md'), 'first\n', 'utf8');
    await gitAdd(repo, ['orig.md']);
    const firstSha = await gitCommit(
      repo,
      {
        operation: 'op',
        summary: 'first',
        requestId: newRequestId(),
        provenance: { kind: 'human' },
      },
      TEST_IDENTITY,
    );

    await writeFile(path.join(repo, 'orig.md'), 'second\n', 'utf8');
    await gitAdd(repo, ['orig.md']);
    const secondSha = await gitCommit(
      repo,
      {
        operation: 'op',
        summary: 'second',
        requestId: newRequestId(),
        provenance: { kind: 'human' },
      },
      TEST_IDENTITY,
    );

    const revertSha = await gitRevert(repo, secondSha, TEST_IDENTITY);
    expect(revertSha).toMatch(/^[0-9a-f]{40}$/);
    expect(revertSha).not.toBe(secondSha);
    expect(revertSha).not.toBe(firstSha);

    const { readFile } = await import('node:fs/promises');
    const content = await readFile(path.join(repo, 'orig.md'), 'utf8');
    expect(content).toBe('first\n');
  });
});
