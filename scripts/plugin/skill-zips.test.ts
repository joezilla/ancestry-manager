import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { crc32, inflateRawSync } from 'node:zlib';
import { afterAll, describe, expect, it } from 'vitest';
import { parseFrontmatter } from '@otlet/core';
import { skillUploadProblems } from './skill-rules.js';
import { createZip, ZipLimitError } from './zip.js';
import { DEFAULT_PLUGIN_DIR, PLUGIN_ZIP, SkillZipError, UPLOAD_MAX_FILES, main, packageSkills, pluginFiles, skillFolders } from './skill-zips.js';

const modes = new Map<string, number>();

/** Read a ZIP through its central directory; checks each entry's CRC. Unix modes go to `modes`. */
function readZip(buf: Buffer): Map<string, Buffer | null> {
  const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  expect(eocd).toBeGreaterThan(-1);
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const out = new Map<string, Buffer | null>();
  for (let i = 0; i < count; i++) {
    expect(buf.readUInt32LE(p)).toBe(0x02014b50);
    const method = buf.readUInt16LE(p + 10);
    const crc = buf.readUInt32LE(p + 16);
    const size = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString('utf8');
    modes.set(name, buf.readUInt32LE(p + 38) >>> 16);
    expect(buf.readUInt32LE(local)).toBe(0x04034b50);
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const body = buf.subarray(start, start + size);
    if (name.endsWith('/')) {
      out.set(name, null);
    } else {
      const data = method === 8 ? inflateRawSync(body) : Buffer.from(body);
      expect(crc32(data), name).toBe(crc);
      out.set(name, data);
    }
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

const tmp = mkdtempSync(path.join(tmpdir(), 'otlet-skill-zips-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

/** A plugin folder with invented skills. */
function fixturePlugin(name: string, skills: Record<string, string>): string {
  const dir = path.join(tmp, name, 'otlet');
  mkdirSync(path.join(dir, '.claude-plugin'), { recursive: true });
  writeFileSync(path.join(dir, '.claude-plugin', 'plugin.json'), '{"name":"otlet","version":"0.0.0"}');
  writeFileSync(path.join(dir, '.mcp.json'), '{"mcpServers":{}}');
  writeFileSync(path.join(dir, 'README.md'), '# Otlet\n');
  writeFileSync(path.join(dir, '.env'), 'SECRET=not-for-a-zip\n');
  mkdirSync(path.join(dir, 'node_modules', 'x'), { recursive: true });
  writeFileSync(path.join(dir, 'node_modules', 'x', 'index.js'), '');
  for (const [skill, frontmatter] of Object.entries(skills)) {
    mkdirSync(path.join(dir, 'skills', skill, 'references'), { recursive: true });
    writeFileSync(path.join(dir, 'skills', skill, 'SKILL.md'), `---\n${frontmatter}\n---\n# ${skill}\n`);
    writeFileSync(path.join(dir, 'skills', skill, 'references', 'steps.md'), 'Ask before changing Karl Reppot.\n');
    writeFileSync(path.join(dir, 'skills', skill, '.DS_Store'), 'junk');
  }
  return dir;
}

describe('skillUploadProblems', () => {
  it('accepts a valid skill', () => {
    expect(skillUploadProblems('person-review', { name: 'person-review', description: 'Review one person in the archive, fact by fact.' })).toEqual([]);
  });

  it('refuses names that break the upload rules', () => {
    expect(skillUploadProblems('a', {})).toEqual(['name is missing', 'description is missing']);
    expect(skillUploadProblems('other', { name: 'person-review', description: 'x' })[0]).toMatch(/differs from its folder/);
    expect(skillUploadProblems('Person_Review', { name: 'Person_Review', description: 'x' }).join()).toMatch(/lowercase/);
    expect(skillUploadProblems('a--b', { name: 'a--b', description: 'x' }).join()).toMatch(/single hyphens/);
    expect(skillUploadProblems('-a', { name: '-a', description: 'x' }).join()).toMatch(/single hyphens/);
    const long = 'a'.repeat(65);
    expect(skillUploadProblems(long, { name: long, description: 'x' }).join()).toMatch(/65 characters/);
    expect(skillUploadProblems('claude-helper', { name: 'claude-helper', description: 'x' }).join()).toMatch(/reserved word "claude"/);
    expect(skillUploadProblems('a', { name: 7, description: 'x' })).toEqual(['name must be a string (it is number)']);
  });

  it('says so when the description is not a string', () => {
    expect(skillUploadProblems('a', { name: 'a', description: 12 }).join()).toMatch(/description must be a string \(it is number; quote it/);
    expect(skillUploadProblems('a', { name: 'a', description: ['x'] }).join()).toMatch(/must be a string/);
    expect(skillUploadProblems('a', { name: 'a', description: '   ' })).toEqual(['description is missing']);
  });

  it('every skill of the real plugin meets the upload rules', () => {
    const problems = skillFolders(DEFAULT_PLUGIN_DIR).flatMap((s) => {
      const text = readFileSync(path.join(DEFAULT_PLUGIN_DIR, 'skills', s, 'SKILL.md'), 'utf8').replace(/\r\n?/g, '\n');
      return skillUploadProblems(s, parseFrontmatter(text).frontmatter as unknown as Record<string, unknown>).map((p) => `${s}: ${p}`);
    });
    expect(problems).toEqual([]);
  });

  it('refuses long descriptions and XML tags, but allows the word Claude in a description', () => {
    expect(skillUploadProblems('a', { name: 'a', description: 'x'.repeat(1025) }).join()).toMatch(/1025 characters/);
    expect(skillUploadProblems('a', { name: 'a', description: 'x'.repeat(1024) })).toEqual([]);
    expect(skillUploadProblems('a', { name: 'a', description: 'Use <tool> first.' }).join()).toMatch(/< or >.*XML/);
    expect(skillUploadProblems('a', { name: 'a', description: 'Claude approves only when asked.' })).toEqual([]);
  });
});

describe('createZip', () => {
  it('writes entries that read back byte for byte, with / paths and directories', () => {
    const data = Buffer.from('Anna Reppot, baptized 1881\n'.repeat(50));
    const zip = createZip([{ path: 'skill/' }, { path: 'skill/references/' }, { path: 'skill/SKILL.md', data }, { path: 'skill/references/empty.md', data: Buffer.alloc(0) }]);
    const read = readZip(zip);
    expect([...read.keys()]).toEqual(['skill/', 'skill/references/', 'skill/SKILL.md', 'skill/references/empty.md']);
    expect(read.get('skill/SKILL.md')!.equals(data)).toBe(true);
    expect(read.get('skill/references/empty.md')!.length).toBe(0);
    expect(zip.length).toBeLessThan(data.length); // deflated
  });

  it('gives the same bytes for the same input', () => {
    const entries = [{ path: 'a/' }, { path: 'a/b.md', data: Buffer.from('same') }];
    expect(createZip(entries).equals(createZip(entries))).toBe(true);
  });

  it('refuses unsafe or ambiguous paths', () => {
    for (const bad of ['/abs.md', '../up.md', 'a/../b.md', 'a\\b.md', 'a//b.md', '', './a.md']) {
      expect(() => createZip([{ path: bad, data: Buffer.from('x') }]), bad).toThrow(/bad path/);
    }
    expect(() => createZip([{ path: 'a.md/' , data: Buffer.from('x') }])).toThrow(/bad path|directory/);
    expect(() => createZip([{ path: 'a' }])).toThrow(/directory/);
    expect(() => createZip([{ path: 'a.md', data: Buffer.from('x') }, { path: 'a.md', data: Buffer.from('y') }])).toThrow(/duplicate/);
  });

  it('keeps the executable bit, and refuses what would need ZIP64', () => {
    readZip(createZip([{ path: 'run.sh', data: Buffer.from('#!/bin/sh\n'), executable: true }, { path: 'a.md', data: Buffer.from('a') }]));
    expect(modes.get('run.sh')).toBe(0o100755);
    expect(modes.get('a.md')).toBe(0o100644);
    const many = Array.from({ length: 0x10000 }, (_, i) => ({ path: `d${i}/` }));
    expect(() => createZip(many)).toThrow(ZipLimitError);
    expect(() => createZip(many)).toThrow(/ZIP64/);
  });

  it('is read by the system unzip, where there is one', () => {
    let hasUnzip = true;
    try {
      execFileSync('unzip', ['-v'], { stdio: 'ignore' });
    } catch {
      hasUnzip = false;
    }
    if (!hasUnzip) return;
    const file = path.join(tmp, 'check.zip');
    writeFileSync(file, createZip([{ path: 'x/' }, { path: 'x/SKILL.md', data: Buffer.from('---\nname: x\n---\n') }]));
    expect(execFileSync('unzip', ['-t', file], { encoding: 'utf8' })).toMatch(/No errors detected/);
  });
});

describe('packageSkills', () => {
  it('writes one zip per skill with the skill folder at the top, and the plugin zip', () => {
    const plugin = fixturePlugin('ok', {
      'alpha-skill': 'name: alpha-skill\ndescription: Alpha does the first thing for the researcher.',
      'beta-skill': 'name: beta-skill\ndescription: >-\n  Beta does the second thing,\n  over two lines.',
    });
    const out = path.join(tmp, 'ok-out');
    const written = packageSkills({ pluginDir: plugin, outDir: out });
    expect(written.map((w) => path.basename(w.file))).toEqual(['alpha-skill.zip', 'beta-skill.zip', PLUGIN_ZIP]);

    const alpha = readZip(readFileSync(path.join(out, 'alpha-skill.zip')));
    expect([...alpha.keys()]).toEqual(['alpha-skill/', 'alpha-skill/references/', 'alpha-skill/references/steps.md', 'alpha-skill/SKILL.md']);
    expect(alpha.get('alpha-skill/SKILL.md')!.toString()).toContain('name: alpha-skill');

    const whole = readZip(readFileSync(path.join(out, PLUGIN_ZIP)));
    expect(whole.has('otlet/.claude-plugin/plugin.json')).toBe(true);
    expect(whole.has('otlet/.mcp.json')).toBe(true);
    expect(whole.has('otlet/skills/beta-skill/SKILL.md')).toBe(true);
    expect([...whole.keys()].every((k) => k.startsWith('otlet/'))).toBe(true);
    expect(whole.has('otlet/README.md')).toBe(true);
    // Outside a git checkout only the allow-listed parts are packed: no .env, no node_modules, no OS junk.
    expect([...whole.keys()].filter((k) => k.endsWith('.DS_Store') || k.includes('.env') || k.includes('node_modules'))).toEqual([]);
  });

  it.skipIf(process.platform === 'win32')('refuses a symbolic link with a clear error, writing nothing', () => {
    const plugin = fixturePlugin('link', { 'alpha-skill': 'name: alpha-skill\ndescription: Alpha does the first thing for the researcher.' });
    symlinkSync(path.join(plugin, 'skills', 'alpha-skill', 'references', 'steps.md'), path.join(plugin, 'skills', 'alpha-skill', 'link.md'));
    const out = path.join(tmp, 'link-out');
    expect(() => packageSkills({ pluginDir: plugin, outDir: out })).toThrow(/skills\/alpha-skill\/link\.md is a symbolic link/);
    expect(existsSync(out)).toBe(false);
  });

  it('in a git checkout, packs only the files git tracks, with their executable bit', () => {
    const repo = path.join(tmp, 'git-repo');
    mkdirSync(repo, { recursive: true });
    const plugin = fixturePlugin('git-repo', { 'alpha-skill': 'name: alpha-skill\ndescription: Alpha does the first thing for the researcher.' });
    writeFileSync(path.join(plugin, 'skills', 'alpha-skill', 'run.sh'), '#!/bin/sh\necho hi\n');
    chmodSync(path.join(plugin, 'skills', 'alpha-skill', 'run.sh'), 0o755);
    const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd: path.dirname(plugin), stdio: 'ignore' });
    git('init', '-q');
    git('add', 'otlet/.claude-plugin', 'otlet/.mcp.json', 'otlet/skills/alpha-skill/SKILL.md', 'otlet/skills/alpha-skill/run.sh');
    writeFileSync(path.join(plugin, 'skills', 'alpha-skill', 'notes.swp'), 'draft');
    expect(pluginFiles(plugin)).toEqual(['.claude-plugin/plugin.json', '.mcp.json', 'skills/alpha-skill/SKILL.md', 'skills/alpha-skill/run.sh']);
    const out = path.join(tmp, 'git-out');
    packageSkills({ pluginDir: plugin, outDir: out });
    const alpha = readZip(readFileSync(path.join(out, 'alpha-skill.zip')));
    expect([...alpha.keys()]).toEqual(['alpha-skill/', 'alpha-skill/SKILL.md', 'alpha-skill/run.sh']);
    if (process.platform !== 'win32') expect(modes.get('alpha-skill/run.sh')).toBe(0o100755);
    expect(modes.get('alpha-skill/SKILL.md')).toBe(0o100644);
  });

  it('refuses an output folder inside the plugin folder', () => {
    const plugin = fixturePlugin('out-inside', { 'alpha-skill': 'name: alpha-skill\ndescription: Alpha does the first thing for the researcher.' });
    for (const out of [plugin, path.join(plugin, 'dist')]) {
      expect(() => packageSkills({ pluginDir: plugin, outDir: out }), out).toThrow(/inside the plugin folder/);
    }
    expect(existsSync(path.join(plugin, 'dist'))).toBe(false);
  });

  it('refuses a zip past the upload limit on files, leaving the old zips in place', () => {
    const plugin = fixturePlugin('too-many', { 'big-skill': 'name: big-skill\ndescription: A skill with far too many reference files.' });
    const out = path.join(tmp, 'too-many-out');
    mkdirSync(out, { recursive: true });
    writeFileSync(path.join(out, PLUGIN_ZIP), 'old');
    for (let i = 0; i <= UPLOAD_MAX_FILES; i++) writeFileSync(path.join(plugin, 'skills', 'big-skill', 'references', `r${i}.md`), '');
    expect(() => packageSkills({ pluginDir: plugin, outDir: out })).toThrow(/big-skill\.zip: 500[0-9] files, more than the upload's 5000/);
    expect(readFileSync(path.join(out, PLUGIN_ZIP), 'utf8')).toBe('old');
  });

  it('with --out, clears old zips only from a folder it wrote before', () => {
    const plugin = fixturePlugin('stale', { 'alpha-skill': 'name: alpha-skill\ndescription: Alpha does the first thing for the researcher.' });
    const ours = path.join(tmp, 'stale-ours');
    mkdirSync(ours, { recursive: true });
    writeFileSync(path.join(ours, PLUGIN_ZIP), 'old');
    writeFileSync(path.join(ours, 'renamed-skill.zip'), 'old');
    writeFileSync(path.join(ours, 'keep.txt'), 'mine');
    packageSkills({ pluginDir: plugin, outDir: ours });
    expect(readdirSync(ours).sort()).toEqual(['alpha-skill.zip', 'keep.txt', PLUGIN_ZIP].sort());
    const other = path.join(tmp, 'stale-other');
    mkdirSync(other, { recursive: true });
    writeFileSync(path.join(other, 'photos.zip'), 'someone else');
    packageSkills({ pluginDir: plugin, outDir: other });
    expect(readdirSync(other)).toContain('photos.zip');
  });

  it('refuses, writing nothing, when a skill breaks the upload rules', () => {
    const plugin = fixturePlugin('bad', {
      'good-skill': 'name: good-skill\ndescription: A fine skill for the researcher.',
      'bad-skill': 'name: Bad Skill\ndescription: Uses <xml>.',
    });
    const out = path.join(tmp, 'bad-out');
    expect(() => packageSkills({ pluginDir: plugin, outDir: out })).toThrow(SkillZipError);
    expect(() => packageSkills({ pluginDir: plugin, outDir: out })).toThrow(/bad-skill: name "Bad Skill" differs from its folder[\s\S]*XML/);
    expect(existsSync(out)).toBe(false);
  });

  it('packages every skill of the real plugin', () => {
    const out = path.join(tmp, 'real-out');
    const written = packageSkills({ outDir: out });
    const skills = skillFolders(DEFAULT_PLUGIN_DIR);
    expect(skills).toContain('otlet-research');
    expect(written.map((w) => path.basename(w.file)).sort()).toEqual([...skills.map((s) => `${s}.zip`), PLUGIN_ZIP].sort());
    for (const s of skills) {
      const zip = readZip(readFileSync(path.join(out, `${s}.zip`)));
      expect(zip.has(`${s}/SKILL.md`), s).toBe(true);
      expect([...zip.keys()].every((k) => k.startsWith(`${s}/`)), s).toBe(true);
    }
    expect(readZip(readFileSync(path.join(out, PLUGIN_ZIP))).has('otlet/.claude-plugin/plugin.json')).toBe(true);
  });

  it('main takes --out and refuses anything else', () => {
    const out = path.join(tmp, 'cli-out');
    const write = process.stdout.write.bind(process.stdout);
    const err = process.stderr.write.bind(process.stderr);
    const said: string[] = [];
    process.stdout.write = ((s: string) => (said.push(s), true)) as typeof process.stdout.write;
    process.stderr.write = ((s: string) => (said.push(s), true)) as typeof process.stderr.write;
    try {
      expect(main(['--', '--out', out])).toBe(0);
      expect(main(['--bogus'])).toBe(2);
      expect(main(['--out'])).toBe(2);
    } finally {
      process.stdout.write = write;
      process.stderr.write = err;
    }
    expect(readdirSync(out)).toContain(PLUGIN_ZIP);
    expect(said.join('')).toMatch(/wrote .*otlet-research\.zip/);
  });
});
