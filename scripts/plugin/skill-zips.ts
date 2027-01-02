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
 * Packs only the files git tracks in the plugin folder (outside a git
 * checkout: `.claude-plugin/`, `.mcp.json`, `README.md` and `skills/`).
 * Refuses, writing nothing, when a skill's frontmatter breaks the upload
 * rules (skill-rules.ts), a file is a symbolic link, a zip passes the upload
 * limits, or `--out` is inside the plugin folder. Reads only the plugin
 * folder (and asks git which files it tracks); no network.
 */
import { execFileSync } from 'node:child_process';
import { lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync, type Stats } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseFrontmatter } from '@otlet/core';
import { skillUploadProblems } from './skill-rules.js';
import { createZip, type ZipEntry } from './zip.js';

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const DEFAULT_PLUGIN_DIR = path.join(REPO_ROOT, 'plugins', 'otlet');
export const DEFAULT_OUT_DIR = path.join(REPO_ROOT, 'dist', 'claude-skills');
export const PLUGIN_ZIP = 'otlet-plugin.zip';

/**
 * Anthropic's limits for an uploaded plugin (claude.com/docs/plugins/platform-support:
 * at most 5,000 files and 200 MB; the Cowork guide says 200 MB uncompressed).
 * Applied to every zip, the zip's own size and its contents' size alike.
 */
export const UPLOAD_MAX_FILES = 5000;
export const UPLOAD_MAX_BYTES = 200 * 1024 * 1024;

const USAGE = 'usage: pnpm plugin:skill-zips [--out <dir>]';
/** Files an operating system leaves behind; never packaged. */
const JUNK = new Set(['.DS_Store', 'Thumbs.db', 'desktop.ini']);
/** Outside a git checkout, only these parts of the plugin folder are packaged. */
const FALLBACK_TOP = new Set(['.claude-plugin', '.mcp.json', 'README.md', 'skills']);

export class SkillZipError extends Error {}

/**
 * The plugin's files, relative to its folder with `/` separators, sorted: the
 * files git tracks there (so an untracked `.env`, a swap file or
 * `node_modules` never lands in a zip), or, outside a git checkout, the
 * allow-listed parts. A symbolic link is refused: the upload can't hold one,
 * and following it could pack files from elsewhere.
 */
export function pluginFiles(pluginDir: string): string[] {
  let listed: string[] | null = null;
  try {
    const out = execFileSync('git', ['-C', pluginDir, 'ls-files', '-z', '--', '.'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    listed = out.split('\0').filter(Boolean);
  } catch {
    listed = null;
  }
  if (listed !== null && listed.length === 0) throw new SkillZipError(`git tracks no files in ${pluginDir}; add them (git add) first`);
  const files = listed ?? walk(pluginDir, '').filter((f) => FALLBACK_TOP.has(f.split('/', 1)[0]!));
  const kept: string[] = [];
  for (const rel of files) {
    if (rel.split('/').some((part) => JUNK.has(part))) continue;
    let st: Stats;
    try {
      st = lstatSync(path.join(pluginDir, rel));
    } catch {
      continue; // tracked but deleted in the working folder
    }
    if (st.isSymbolicLink()) throw new SkillZipError(`${rel} is a symbolic link; replace it with the file or folder itself`);
    if (!st.isFile()) throw new SkillZipError(`${rel} is not a regular file`);
    kept.push(rel);
  }
  return kept.sort();
}

/** Every file under `dir` (relative, `/`), refusing symbolic links. */
function walk(root: string, rel: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(path.join(root, rel)).sort()) {
    const r = rel ? `${rel}/${name}` : name;
    const st = lstatSync(path.join(root, r));
    if (st.isSymbolicLink()) {
      if (JUNK.has(name)) continue;
      throw new SkillZipError(`${r} is a symbolic link; replace it with the file or folder itself`);
    }
    if (st.isDirectory()) out.push(...walk(root, r));
    else out.push(r);
  }
  return out;
}

/** Archive entries for `files` (relative to `base`) under `prefix/`: each folder, then its subfolders, then its files. */
function entriesFor(base: string, files: readonly string[], prefix: string): ZipEntry[] {
  interface Dir { dirs: Map<string, Dir>; files: string[] }
  const tree: Dir = { dirs: new Map(), files: [] };
  for (const f of files) {
    const parts = f.split('/');
    let d = tree;
    for (const part of parts.slice(0, -1)) {
      let next = d.dirs.get(part);
      if (!next) d.dirs.set(part, (next = { dirs: new Map(), files: [] }));
      d = next;
    }
    d.files.push(parts[parts.length - 1]!);
  }
  const out: ZipEntry[] = [];
  const emit = (d: Dir, rel: string): void => {
    out.push({ path: `${prefix}/${rel}` });
    for (const name of [...d.dirs.keys()].sort()) emit(d.dirs.get(name)!, `${rel}${name}/`);
    for (const name of [...d.files].sort()) {
      const p = path.join(base, ...`${rel}${name}`.split('/'));
      out.push({ path: `${prefix}/${rel}${name}`, data: readFileSync(p), executable: (lstatSync(p).mode & 0o111) !== 0 });
    }
  };
  emit(tree, '');
  return out;
}

/** The skill folders of a plugin: folders under `skills/` with a SKILL.md among the packaged files. */
export function skillFolders(pluginDir: string, files: readonly string[] = pluginFiles(pluginDir)): string[] {
  return [...new Set(files.filter((f) => /^skills\/[^/]+\/SKILL\.md$/.test(f)).map((f) => f.split('/')[1]!))].sort();
}

export interface WrittenZip {
  file: string;
  bytes: number;
  entries: number;
}

const MB = (n: number): string => `${(n / 1024 / 1024).toFixed(1)} MB`;

/** Is `child` the folder `parent` or inside it? */
function inside(parent: string, child: string): boolean {
  const r = path.relative(path.resolve(parent), path.resolve(child));
  return r === '' || (!r.startsWith('..') && !path.isAbsolute(r));
}

/**
 * Check every skill, build every zip in memory, then write them. Throws
 * SkillZipError, writing and removing nothing, on a rule break, a link, a
 * limit or an output folder inside the plugin.
 */
export function packageSkills(opts: { pluginDir?: string; outDir?: string } = {}): WrittenZip[] {
  const pluginDir = path.resolve(opts.pluginDir ?? DEFAULT_PLUGIN_DIR);
  const outDir = path.resolve(opts.outDir ?? DEFAULT_OUT_DIR);
  if (inside(pluginDir, outDir)) throw new SkillZipError(`the output folder ${outDir} is inside the plugin folder; choose one outside it`);
  const files = pluginFiles(pluginDir);
  const skills = skillFolders(pluginDir, files);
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

  const archives: Array<{ name: string; entries: ZipEntry[] }> = skills.map((s) => {
    const mine = files.filter((f) => f.startsWith(`skills/${s}/`)).map((f) => f.slice(`skills/${s}/`.length));
    return { name: `${s}.zip`, entries: entriesFor(path.join(pluginDir, 'skills', s), mine, s) };
  });
  archives.push({ name: PLUGIN_ZIP, entries: entriesFor(pluginDir, files, path.basename(pluginDir)) });

  const built = archives.map(({ name, entries }) => {
    const fileCount = entries.filter((e) => e.data !== undefined).length;
    const unpacked = entries.reduce((n, e) => n + (e.data?.length ?? 0), 0);
    if (fileCount > UPLOAD_MAX_FILES) throw new SkillZipError(`${name}: ${fileCount} files, more than the upload's ${UPLOAD_MAX_FILES}`);
    if (unpacked > UPLOAD_MAX_BYTES) throw new SkillZipError(`${name}: ${MB(unpacked)} unpacked, more than the upload's ${MB(UPLOAD_MAX_BYTES)}`);
    let zip: Buffer;
    try {
      zip = createZip(entries);
    } catch (err) {
      throw new SkillZipError(`${name}: ${err instanceof Error ? err.message : String(err)}`);
    }
    if (zip.length > UPLOAD_MAX_BYTES) throw new SkillZipError(`${name}: ${MB(zip.length)}, more than the upload's ${MB(UPLOAD_MAX_BYTES)}`);
    return { name, zip, entries: entries.length };
  });

  // Only now, with every zip built, clear old zips: the whole default folder (it belongs to this
  // script), or in an --out folder that already holds our plugin zip, the .zip files directly in it,
  // so a renamed skill leaves no old zip behind. Any other --out folder is left as it is.
  if (opts.outDir === undefined) {
    rmSync(outDir, { recursive: true, force: true });
  } else if (existsFile(path.join(outDir, PLUGIN_ZIP))) {
    for (const f of readdirSync(outDir)) if (f.endsWith('.zip') && existsFile(path.join(outDir, f))) rmSync(path.join(outDir, f));
  }
  mkdirSync(outDir, { recursive: true });
  return built.map(({ name, zip, entries }) => {
    const file = path.join(outDir, name);
    writeFileSync(file, zip);
    return { file, bytes: zip.length, entries };
  });
}

function existsFile(p: string): boolean {
  try {
    return lstatSync(p).isFile();
  } catch {
    return false;
  }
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
