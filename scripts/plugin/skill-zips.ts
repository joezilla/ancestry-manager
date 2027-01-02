/**
 * `plugin:skill-zips`: package the Otlet plugin's skills for upload to
 * claude.ai or Claude Desktop (Customize → Skills → Add → Upload skill), where
 * Claude Code plugins aren't installed the Claude Code way.
 *
 *   pnpm plugin:skill-zips [--out <dir>]
 *
 * Writes, into `dist/claude-skills/` at the repository root (or `--out`):
 * - `<skill>.zip` per skill folder, with the folder itself at the top of the
 *   archive (`<skill>/SKILL.md`, `<skill>/references/…`), the layout the
 *   upload expects;
 * - `otlet-plugin.zip`, the whole plugin under one top folder, for the
 *   "Upload plugin" choice (which refuses a bare skill).
 *
 * Refuses, writing nothing, when a skill's frontmatter breaks the upload
 * rules (skill-rules.ts). Reads only the plugin folder; no network.
 */
import { lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseFrontmatter } from '@otlet/core';
import { skillUploadProblems } from './skill-rules.js';
import { createZip, type ZipEntry } from './zip.js';

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const DEFAULT_PLUGIN_DIR = path.join(REPO_ROOT, 'plugins', 'otlet');
export const DEFAULT_OUT_DIR = path.join(REPO_ROOT, 'dist', 'claude-skills');
export const PLUGIN_ZIP = 'otlet-plugin.zip';

const USAGE = 'usage: pnpm plugin:skill-zips [--out <dir>]';
/** Files an operating system leaves behind; never packaged. */
const JUNK = new Set(['.DS_Store', 'Thumbs.db', 'desktop.ini']);

export class SkillZipError extends Error {}

/** Entries for `dir`, placed under `prefix/` in the archive: folders first, then files, sorted; links skipped. */
function entriesFor(dir: string, prefix: string): ZipEntry[] {
  const out: ZipEntry[] = [{ path: `${prefix}/` }];
  const names = readdirSync(dir).filter((n) => !JUNK.has(n)).sort();
  for (const name of names) {
    const p = path.join(dir, name);
    const st = lstatSync(p);
    if (st.isSymbolicLink()) continue;
    if (st.isDirectory()) out.push(...entriesFor(p, `${prefix}/${name}`));
  }
  for (const name of names) {
    const p = path.join(dir, name);
    if (lstatSync(p).isFile()) out.push({ path: `${prefix}/${name}`, data: readFileSync(p) });
  }
  return out;
}

/** The skill folders of a plugin: folders under `skills/` with a SKILL.md. */
export function skillFolders(pluginDir: string): string[] {
  const skillsDir = path.join(pluginDir, 'skills');
  return readdirSync(skillsDir)
    .filter((d) => {
      const p = path.join(skillsDir, d);
      if (!lstatSync(p).isDirectory()) return false;
      try {
        return lstatSync(path.join(p, 'SKILL.md')).isFile();
      } catch {
        return false;
      }
    })
    .sort();
}

export interface WrittenZip {
  file: string;
  bytes: number;
  entries: number;
}

/** Check every skill, then write the zips. Throws SkillZipError (nothing written) on a rule break. */
export function packageSkills(opts: { pluginDir?: string; outDir?: string } = {}): WrittenZip[] {
  const pluginDir = opts.pluginDir ?? DEFAULT_PLUGIN_DIR;
  const outDir = opts.outDir ?? DEFAULT_OUT_DIR;
  const skills = skillFolders(pluginDir);
  if (skills.length === 0) throw new SkillZipError(`no skills under ${path.join(pluginDir, 'skills')}`);
  const problems = skills.flatMap((s) => {
    const text = readFileSync(path.join(pluginDir, 'skills', s, 'SKILL.md'), 'utf8').replace(/\r\n?/g, '\n');
    let fm: Record<string, unknown>;
    try {
      fm = parseFrontmatter(text).frontmatter as unknown as Record<string, unknown>;
    } catch (err) {
      return [`${s}: frontmatter does not parse (${err instanceof Error ? err.message : String(err)})`];
    }
    return skillUploadProblems(s, fm).map((p) => `${s}: ${p}`);
  });
  if (problems.length > 0) throw new SkillZipError(`skills that can't be uploaded:\n  ${problems.join('\n  ')}`);

  const archives: Array<{ name: string; entries: ZipEntry[] }> = skills.map((s) => ({ name: `${s}.zip`, entries: entriesFor(path.join(pluginDir, 'skills', s), s) }));
  archives.push({ name: PLUGIN_ZIP, entries: entriesFor(pluginDir, path.basename(pluginDir)) });

  // The default folder belongs to this script: start it empty, so a renamed skill leaves no old zip behind.
  if (opts.outDir === undefined) rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });
  return archives.map(({ name, entries }) => {
    const zip = createZip(entries);
    const file = path.join(outDir, name);
    writeFileSync(file, zip);
    return { file, bytes: zip.length, entries: entries.length };
  });
}

export function main(argv: readonly string[]): number {
  let outDir: string | undefined;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === '--') continue;
    if (a === '--out' || a.startsWith('--out=')) {
      const v = a === '--out' ? argv[++i] : a.slice('--out='.length);
      if (!v || v.startsWith('--') || outDir !== undefined) {
        process.stderr.write(`${USAGE}\n`);
        return 2;
      }
      outDir = path.resolve(process.env.INIT_CWD ?? process.cwd(), v);
    } else {
      process.stderr.write(`unknown argument ${a}\n${USAGE}\n`);
      return 2;
    }
  }
  try {
    const written = packageSkills(outDir === undefined ? {} : { outDir });
    for (const w of written) process.stdout.write(`wrote ${path.relative(process.env.INIT_CWD ?? process.cwd(), w.file) || w.file} (${Math.ceil(w.bytes / 1024)} KB)\n`);
    process.stdout.write('Upload a skill zip in Claude (Customize > Skills > Add > Upload skill), or otlet-plugin.zip with Upload plugin. See docs/operating/claude-plugin.md.\n');
    return 0;
  } catch (err) {
    process.stderr.write(`${err instanceof SkillZipError ? err.message : err instanceof Error ? err.message : String(err)}\n`);
    return 1;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.exitCode = main(process.argv.slice(2));
