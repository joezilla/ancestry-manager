import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

/**
 * docker/backup-appdata.sh with a stand-in `docker` on PATH: which container
 * it stops, that it refuses when it finds none, and that pruning old archives
 * never fails the run.
 */
const SCRIPT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../docker/backup-appdata.sh');

// `docker inspect` answers for the containers in FAKE_CONTAINERS ("name:running …"); stop/start are logged.
const FAKE_DOCKER = `#!/usr/bin/env bash
cmd="$1"; shift
case "$cmd" in
  inspect)
    name="\${@: -1}"
    for c in $FAKE_CONTAINERS; do
      if [ "\${c%%:*}" = "$name" ]; then echo "\${c#*:}"; exit 0; fi
    done
    echo "Error: No such object: $name" >&2; exit 1 ;;
  stop|start) echo "$cmd \${@: -1}" >> "$FAKE_LOG" ;;
  *) exit 1 ;;
esac
`;

let dir: string;
let appdata: string;
let dest: string;
let bin: string;
let log: string;

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'otlet-backup-test-'));
  appdata = path.join(dir, 'appdata');
  dest = path.join(dir, 'backups');
  bin = path.join(dir, 'bin');
  log = path.join(dir, 'docker.log');
  for (const d of ['config', 'state']) mkdirSync(path.join(appdata, d), { recursive: true });
  writeFileSync(path.join(appdata, 'config', 'server-settings.json'), '{}');
  writeFileSync(path.join(appdata, 'state', 'auth.db'), 'test');
  mkdirSync(bin);
  writeFileSync(path.join(bin, 'docker'), FAKE_DOCKER);
  chmodSync(path.join(bin, 'docker'), 0o755);
  writeFileSync(log, '');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function run(containers: string, extra: Record<string, string> = {}, args: string[] = []) {
  const r = spawnSync('bash', [SCRIPT, dest, ...args], {
    encoding: 'utf8',
    env: { PATH: `${bin}:${process.env.PATH}`, OTLET_APPDATA: appdata, FAKE_CONTAINERS: containers, FAKE_LOG: log, ...extra },
  });
  return { status: r.status, stderr: r.stderr, stdout: r.stdout, docker: readFileSync(log, 'utf8').trim().split('\n').filter(Boolean) };
}

const archives = () => readdirSync(dest).filter((f) => f.endsWith('.tar.gz')).sort();

describe('backup-appdata.sh', () => {
  it('stops and restarts the otlet container, and exits 0 with no old-name archives to prune', () => {
    const r = run('otlet:true');
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
    expect(r.docker).toEqual(['stop otlet', 'start otlet']);
    expect(archives()).toHaveLength(1);
  });

  it('finds a container still named ancestry-manager, with a warning', () => {
    const r = run('ancestry-manager:true');
    expect(r.status).toBe(0);
    expect(r.stderr).toMatch(/no container named otlet; using ancestry-manager/);
    expect(r.docker).toEqual(['stop ancestry-manager', 'start ancestry-manager']);
  });

  it('refuses, and archives nothing, when it finds no container', () => {
    const r = run('');
    expect(r.status).toBe(2);
    expect(r.stderr).toMatch(/set OTLET_CONTAINER/);
    expect(r.docker).toEqual([]);
    expect(() => readdirSync(dest)).toThrow();
  });

  it('refuses a named container that does not exist', () => {
    const r = run('otlet:true', { OTLET_CONTAINER: 'my-otlet' });
    expect(r.status).toBe(2);
    expect(r.docker).toEqual([]);
  });

  it('backs up a stopped container without starting it', () => {
    const r = run('otlet:false');
    expect(r.status).toBe(0);
    expect(r.docker).toEqual([]);
    expect(archives()).toHaveLength(1);
  });

  it('keeps the newest archives under either name and removes the rest', () => {
    mkdirSync(dest);
    const old = ['ancestry-manager-appdata-2026-01-01T00-00-00.tar.gz', 'otlet-appdata-2026-01-02T00-00-00.tar.gz', 'otlet-appdata-2026-01-03T00-00-00.tar.gz'];
    old.forEach((f, i) => {
      writeFileSync(path.join(dest, f), 'x');
      const t = new Date(Date.UTC(2026, 0, 1 + i));
      utimesSync(path.join(dest, f), t, t);
    });
    const r = run('otlet:true', {}, ['2']);
    expect(r.status).toBe(0);
    const left = archives();
    expect(left).toHaveLength(2);
    expect(left).toContain('otlet-appdata-2026-01-03T00-00-00.tar.gz');
    expect(left).not.toContain(old[0]);
    expect(left).not.toContain(old[1]);
  });
});
