import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { crc32, inflateRawSync } from 'node:zlib';
import { afterAll, describe, expect, it } from 'vitest';
import { skillUploadProblems } from './skill-rules.js';
import { createZip } from './zip.js';
import { DEFAULT_PLUGIN_DIR, PLUGIN_ZIP, SkillZipError, main, packageSkills, skillFolders } from './skill-zips.js';

/** Read a ZIP through its central directory; checks each entry's CRC. */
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
  });

  it('refuses long descriptions and XML tags, but allows the word Claude in a description', () => {
    expect(skillUploadProblems('a', { name: 'a', description: 'x'.repeat(1025) }).join()).toMatch(/1025 characters/);
    expect(skillUploadProblems('a', { name: 'a', description: 'x'.repeat(1024) })).toEqual([]);
    expect(skillUploadProblems('a', { name: 'a', description: 'Use <tool> first.' }).join()).toMatch(/XML/);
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
    symlinkSync(path.join(plugin, 'skills', 'alpha-skill', 'references', 'steps.md'), path.join(plugin, 'skills', 'alpha-skill', 'link.md'));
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
    expect([...whole.keys()].some((k) => k.endsWith('.DS_Store') || k.endsWith('link.md'))).toBe(false);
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
