import { afterAll, describe, expect, it } from 'vitest';
import { existsSync, lstatSync, mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseFrontmatter } from '@otlet/core';
import { buildDefaultRegistry } from '../operations/index.js';
import { buildToolTable } from './tool-table.js';
// The same rules `pnpm plugin:skill-zips` applies before packaging (one source).
import { skillUploadProblems } from '../../../../scripts/plugin/skill-rules.js';

/**
 * Story 33.1: the Claude plugin (plugins/otlet/) stays in step with the server.
 *
 * Every tool a skill, a reference file, the plugin README, the plugin's JSON or
 * the plugin guide names must be a tool the server really publishes (the tool
 * table is the source of `tools/list`, pinned by server.integration.test.ts and
 * __snapshots__/tools-list.json). Skills name tools by their bare server name
 * (`get_entity`); the one full form allowed is the plugin's own prefix,
 * mcp__plugin_otlet_otlet__<tool>.
 */

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
const PLUGIN = join(REPO, 'plugins', 'otlet');
const GUIDE = join(REPO, 'docs', 'operating', 'claude-plugin.md');
/**
 * The `.mcp.json` server key. A public contract: it is part of every tool name
 * users write into permission rules, hooks and skills, so it is fixed here
 * rather than taken from the server's own name.
 */
const PLUGIN_SERVER_KEY = 'otlet';
/** How Claude Code names a plugin's MCP tools: mcp__plugin_<plugin>_<server>__<tool>. */
const PLUGIN_TOOL_PREFIX = `mcp__plugin_otlet_${PLUGIN_SERVER_KEY}__`;
const SKILL_MAX_LINES = 150;

/**
 * Tool verbs, fixed on purpose (not derived from today's tools): when the last
 * tool with a verb is removed or renamed (say `undo_merge`), a stale mention of
 * it must still count as a tool mention and fail the guard. A new tool with a
 * new verb fails the "covers every tool" test below until its verb is added.
 */
const TOOL_VERBS = [
  'add', 'approve', 'attach', 'audit', 'bulk', 'create', 'delete', 'diff', 'discard', 'end', 'export', 'find', 'get',
  'list', 'mark', 'merge', 'open', 'query', 'reject', 'request', 'search', 'start', 'undo', 'update', 'upload',
] as const;
/** One-word tools: counted only in code spans (they are ordinary words in prose). */
const SINGLE_WORD_TOOLS = ['search', 'query'] as const;

const TABLE = buildToolTable(buildDefaultRegistry());
const TOOL_NAMES: readonly string[] = TABLE.map((e) => e.def.name);

/** Every property name in a JSON Schema, at any depth (nested objects, items, oneOf…). */
function schemaPropertyNames(schema: unknown, into = new Set<string>()): Set<string> {
  if (Array.isArray(schema)) {
    for (const s of schema) schemaPropertyNames(s, into);
  } else if (schema && typeof schema === 'object') {
    const props = (schema as Record<string, unknown>).properties;
    if (props && typeof props === 'object' && !Array.isArray(props)) for (const k of Object.keys(props)) into.add(k);
    for (const v of Object.values(schema)) schemaPropertyNames(v, into);
  }
  return into;
}

/** Argument names of every tool (from their input schemas), plus the `branch` every tool takes. */
const ARG_NAMES: ReadonlySet<string> = (() => {
  const names = new Set<string>(['branch']);
  for (const e of TABLE) schemaPropertyNames(e.def.inputSchema, names);
  for (const t of TOOL_NAMES) names.delete(t);
  return names;
})();

/** Docs that must show an old prefix (the guide's migration section) wrap it in these markers, each on its own line. */
const ALLOW_FOREIGN = /^<!-- plugin-guard: allow-foreign-prefix begin -->$[\s\S]*?^<!-- plugin-guard: allow-foreign-prefix end -->$/gm;

/** Read a text file with CRLF / CR line ends normalised to LF. */
const readText = (p: string) => readFileSync(p, 'utf8').replace(/\r\n?/g, '\n');

interface ToolMentions {
  /** Tool names as written (bare, or with the plugin prefix removed). */
  tools: string[];
  /** Full MCP names with a prefix other than the plugin's (e.g. mcp__ancestry__search). */
  foreign: string[];
}

/**
 * Pull the tool names out of a Markdown or JSON text. A tool mention is
 * - a full name with the plugin prefix (mcp__plugin_otlet_otlet__get_entity), or
 * - any snake_case word whose first part is a tool verb (`get_…`, `undo_…`),
 *   anywhere: code spans (also mid-span), fenced blocks, prose, JSON strings, or
 * - one of the one-word tools in a code span (`search`, `query`).
 * Words that are argument names of some tool (`start_date`, `bulk_request_id`)
 * are not mentions. Any other mcp__…__ name is foreign, except inside an
 * allow-foreign-prefix region.
 */
function extractToolMentions(text: string, argNames: ReadonlySet<string> = ARG_NAMES): ToolMentions {
  const tools = new Set<string>();
  const foreign = new Set<string>();
  const prefixed = /\bmcp__([A-Za-z0-9_-]+?)__([a-z][a-z0-9_]*)/g;
  for (const m of text.matchAll(prefixed)) {
    if (`mcp__${m[1]}__` === PLUGIN_TOOL_PREFIX) tools.add(m[2]!);
  }
  for (const m of text.replace(ALLOW_FOREIGN, '').matchAll(prefixed)) {
    if (`mcp__${m[1]}__` !== PLUGIN_TOOL_PREFIX) foreign.add(m[0]);
  }
  const verbFirst = new RegExp(`\\b(?:${TOOL_VERBS.join('|')})_[a-z0-9_]*[a-z0-9]\\b`, 'g');
  for (const m of text.matchAll(verbFirst)) {
    if (!argNames.has(m[0])) tools.add(m[0]);
  }
  for (const m of text.matchAll(/`([a-z]+)[`\s({]/g)) {
    if ((SINGLE_WORD_TOOLS as readonly string[]).includes(m[1]!)) tools.add(m[1]!);
  }
  return { tools: [...tools].sort(), foreign: [...foreign].sort() };
}

/** Files under `dir`, not following symbolic links (a link is skipped, file or folder). */
function walk(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    const st = lstatSync(p);
    if (st.isSymbolicLink()) return [];
    return st.isDirectory() ? walk(p) : st.isFile() ? [p] : [];
  });
}

/** Frontmatter of a SKILL.md, parsed as YAML (folded and quoted values, CRLF files). */
function skillFrontmatter(text: string): Record<string, unknown> {
  return parseFrontmatter(text.replace(/\r\n?/g, '\n')).frontmatter as unknown as Record<string, unknown>;
}

/** Problems that look like a secret, a personal path or a private address. */
function sensitiveFindings(text: string): string[] {
  const bad: string[] = [];
  if (/\bamt_[A-Za-z0-9_-]{8,}/.test(text)) bad.push('personal token');
  if (/\b[0-9a-f]{32,}\b/i.test(text)) bad.push('long hex string (a token?)');
  if (/\bBearer\s+(?!\$\{)[A-Za-z0-9._~+/=-]{16,}/.test(text)) bad.push('Bearer with a literal token');
  for (const m of text.matchAll(/(?<![A-Za-z0-9_-])[A-Za-z0-9_-]{40,}(?![A-Za-z0-9_-])/g)) {
    // A base64url secret (the local MCP token is 43 chars) mixes cases and digits;
    // identifiers (mcp__plugin_otlet_otlet__get_…) and kebab-case slugs don't.
    if (/[A-Z]/.test(m[0]) && /[a-z]/.test(m[0]) && /\d/.test(m[0])) {
      bad.push('long base64url string (a token?)');
      break;
    }
  }
  if (/\/Users\/[a-z]|\/home\/[a-z]|C:\\Users\\/i.test(text)) bad.push('personal path');
  // Complete IPv4 addresses only (four octets), so a date like 10.05.1881 is not one.
  for (const m of text.matchAll(/(?<![\d.])(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?![\d.]*\d)/g)) {
    const o = m.slice(1, 5).map(Number);
    if (o.some((n) => n > 255)) continue;
    const [a, b] = o as [number, number, number, number];
    if (a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254)) {
      bad.push(`private address ${m[0]}`);
    }
  }
  if (/\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.ts\.net\b/i.test(text)) bad.push('Tailscale host name');
  if (/(?<![0-9a-z:])f[cd][0-9a-f]{2}:[0-9a-f]{0,4}:[0-9a-f:]*/i.test(text)) bad.push('IPv6 private (ULA) address');
  return bad;
}

const rel = (p: string) => relative(REPO, p);
const readJson = (p: string) => JSON.parse(readText(p)) as Record<string, unknown>;

/** prompt_template_id values in a text, with the key quoted ("…" or '…') or bare, after `:` or `=`. */
function templateIds(text: string): string[] {
  return [...text.matchAll(/["']?\bprompt_template_id\b["']?\s*[:=]\s*["']?([^"'\s,}]+)/g)].map((m) => m[1]!);
}

/**
 * The skill folders under `dir` (a folder with a SKILL.md). `statSync` follows a
 * symlinked skill folder; a broken link is skipped. `walk` still skips links
 * inside a folder, so a link loop can't recurse.
 */
function skillFolders(dir: string): string[] {
  return readdirSync(dir).filter((d) => {
    try {
      return statSync(join(dir, d)).isDirectory() && existsSync(join(dir, d, 'SKILL.md'));
    } catch {
      return false;
    }
  });
}

/** Names written as skills: "the `x` skill", "skill `x`", "`/otlet:x`". */
function skillMentions(text: string): string[] {
  const names = new Set<string>();
  for (const m of text.matchAll(/`([a-z][a-z0-9-]*)` skill\b/g)) names.add(m[1]!);
  for (const m of text.matchAll(/\bskill `([a-z][a-z0-9-]*)`/gi)) names.add(m[1]!);
  for (const m of text.matchAll(/\/otlet:([a-z][a-z0-9-]*)/g)) names.add(m[1]!);
  return [...names];
}

describe('extractToolMentions', () => {
  const args = new Set(['person_id', 'start_date', 'end_year', 'bulk_request_id', 'open_only', 'back_text']);

  it('finds tool names in code spans, with or without arguments after them', () => {
    const md = 'Read with `get_entity`, then `add_todo { subject, kind }`; `search` first, or `query(…)`.';
    expect(extractToolMentions(md, args).tools).toEqual(['add_todo', 'get_entity', 'query', 'search']);
  });

  it('finds tool names mid-span, in fenced blocks, in prose and in JSON', () => {
    const md = 'Call `then list_todos` and open_branch in prose.\n\n```json\n{ "tool": "start_batch" }\n```\n';
    expect(extractToolMentions(md, args).tools).toEqual(['list_todos', 'open_branch', 'start_batch']);
    expect(extractToolMentions('{"description": "uses end_batch"}', args).tools).toEqual(['end_batch']);
  });

  it('finds the plugin-prefixed full names', () => {
    expect(extractToolMentions('call mcp__plugin_otlet_otlet__list_todos', args).tools).toEqual(['list_todos']);
  });

  it('ignores argument names of any tool and plain words', () => {
    const md = 'Pass `_request_id`, `person_id`, `bulk_request_id`, start_date, `end_year`, open_only, `back_text`, `branch`, `status: "done"`, search the register.';
    expect(extractToolMentions(md, args)).toEqual({ tools: [], foreign: [] });
  });

  it('still reports a name whose verb no listed tool uses (a removed or renamed tool)', () => {
    expect(extractToolMentions('then `undo_merge` it', args).tools).toEqual(['undo_merge']);
    expect(extractToolMentions('then undo_everything', args).tools).toEqual(['undo_everything']);
  });

  it('reports a misspelt tool under a known verb, so the guard can fail on it', () => {
    expect(extractToolMentions('use `get_person`', args).tools).toEqual(['get_person']);
  });

  it('reports other MCP prefixes as foreign, in Markdown and JSON', () => {
    const md = 'old: mcp__ancestry__search and mcp__otlet__get_entity';
    expect(extractToolMentions(md, args).foreign).toEqual(['mcp__ancestry__search', 'mcp__otlet__get_entity']);
    expect(extractToolMentions('{"allow": ["mcp__ancestry__query"]}', args).foreign).toEqual(['mcp__ancestry__query']);
  });

  it('allows foreign prefixes only inside an allow-foreign-prefix region', () => {
    const md = [
      'before mcp__ancestry__search',
      '<!-- plugin-guard: allow-foreign-prefix begin -->',
      '| old | mcp__ancestry__get_entity |',
      '<!-- plugin-guard: allow-foreign-prefix end -->',
      'after mcp__otlet__list_todos',
    ].join('\n');
    expect(extractToolMentions(md, args).foreign).toEqual(['mcp__ancestry__search', 'mcp__otlet__list_todos']);
    // A marker quoted in prose (not on its own line) opens no region.
    expect(extractToolMentions('see `<!-- plugin-guard: allow-foreign-prefix begin -->` mcp__ancestry__search', args).foreign).toEqual([
      'mcp__ancestry__search',
    ]);
  });

  it('the fixed verb list covers every tool the server publishes, and argument names come from the schemas', () => {
    const verbs: readonly string[] = TOOL_VERBS;
    const singles: readonly string[] = SINGLE_WORD_TOOLS;
    const missing = TOOL_NAMES.filter((n) => (n.includes('_') ? !verbs.includes(n.split('_')[0]!) : !singles.includes(n)));
    expect(missing, 'add the new verb (or one-word tool) to TOOL_VERBS / SINGLE_WORD_TOOLS').toEqual([]);
    expect(ARG_NAMES.has('bulk_request_id')).toBe(true);
    expect(ARG_NAMES.has('get_entity')).toBe(false);
  });
});

describe('the guard helpers', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'otlet-plugin-guard-'));
  afterAll(() => rmSync(tmp, { recursive: true, force: true }));

  it('reads CRLF files as LF and parses CRLF and folded frontmatter', () => {
    const text = '---\r\nname: otlet-research\r\ndescription: >-\r\n  How to research in an Otlet family archive\r\n  as a peer.\r\n---\r\n# Body\r\n';
    const file = join(tmp, 'crlf.md');
    writeFileSync(file, text);
    expect(readText(file)).not.toContain('\r');
    const fm = skillFrontmatter(text);
    expect(fm.name).toBe('otlet-research');
    expect(fm.description).toBe('How to research in an Otlet family archive as a peer.');
  });

  it('walk skips symbolic links', () => {
    mkdirSync(join(tmp, 'd'));
    writeFileSync(join(tmp, 'd', 'a.md'), 'x');
    symlinkSync(join(tmp, 'd'), join(tmp, 'loop'));
    symlinkSync(join(tmp, 'd', 'a.md'), join(tmp, 'b.md'));
    expect(walk(tmp).map((p) => relative(tmp, p)).filter((p) => !p.startsWith('crlf'))).toEqual([join('d', 'a.md')]);
  });

  it('flags tokens, paths and private addresses, but not dates, ULIDs or identifiers', () => {
    expect(sensitiveFindings('Authorization: Bearer abcdefghijklmnop1234')).toContain('Bearer with a literal token');
    expect(sensitiveFindings('token: O1waPJszq8ksPxaUrl1vw46jNZTxRySqSiss1rhz5s')).toContain('long base64url string (a token?)');
    expect(sensitiveFindings('at http://10.0.4.2:3000')).toEqual(['private address 10.0.4.2']);
    expect(sensitiveFindings('at 100.101.5.9 and 172.20.0.1 and 192.168.1.20')).toHaveLength(3);
    expect(sensitiveFindings('https://nas.tail1234.ts.net')).toEqual(['Tailscale host name']);
    expect(sensitiveFindings('http://[fd12:3456::1]:3000')).toEqual(['IPv6 private (ULA) address']);
    const clean = [
      'born 10.05.1881, baptized 12.05.1881; version 3.0.0; http://127.0.0.1:3000',
      'Authorization: Bearer ${user_config.token}; Bearer <token>; paste without `Bearer `',
      'id 01JH5Z8Q4T6W2Y9B3C7D1F5G8K; mcp__plugin_otlet_otlet__find_unreferenced_attachments; https-reverse-proxy-with-a-very-long-slug-name',
      'public 100.20.3.4 and 8.8.8.8 and 300.1.1.1',
    ].join('\n');
    expect(sensitiveFindings(clean)).toEqual([]);
  });
});

describe('the Claude plugin (plugins/otlet) agrees with the server', () => {
  const pluginFiles = walk(PLUGIN);
  const scanned = [...pluginFiles.filter((p) => p.endsWith('.md') || p.endsWith('.json')), join(REPO, '.claude-plugin/marketplace.json'), GUIDE].filter((p) =>
    existsSync(p),
  );
  const skillsDir = join(PLUGIN, 'skills');

  it('has its files where the plugin docs say', () => {
    for (const p of [join(REPO, '.claude-plugin/marketplace.json'), join(PLUGIN, '.claude-plugin/plugin.json'), join(PLUGIN, '.mcp.json'), join(PLUGIN, 'README.md'), GUIDE]) {
      expect(existsSync(p), rel(p)).toBe(true);
    }
  });

  it('names only tools the server publishes, by their bare or plugin-prefixed name', () => {
    const unknown: string[] = [];
    const foreign: string[] = [];
    for (const file of scanned) {
      const found = extractToolMentions(readText(file));
      for (const t of found.tools) if (!TOOL_NAMES.includes(t)) unknown.push(`${rel(file)}: ${t}`);
      for (const f of found.foreign) foreign.push(`${rel(file)}: ${f}`);
    }
    expect(unknown, 'tools the server does not have (renamed, removed or misspelt?)').toEqual([]);
    expect(foreign, `use the bare tool name or ${PLUGIN_TOOL_PREFIX}<tool>`).toEqual([]);
  });

  it('the research skill actually names tools (the guard is not vacuous)', () => {
    const skill = join(skillsDir, 'otlet-research');
    const names = new Set(walk(skill).filter((p) => p.endsWith('.md')).flatMap((p) => extractToolMentions(readText(p)).tools));
    for (const t of ['start_batch', 'end_batch', 'add_todo', 'list_todos', 'approve_staged_write', 'bulk_approve_staged_writes', 'get_tree_quality', 'open_branch']) {
      expect(names.has(t), t).toBe(true);
    }
  });

  it('every skill has a short SKILL.md whose name matches its folder and which has a description', () => {
    const skills = readdirSync(skillsDir).filter((d) => lstatSync(join(skillsDir, d)).isDirectory());
    expect(skills).toContain('otlet-research');
    for (const s of skills) {
      const file = join(skillsDir, s, 'SKILL.md');
      expect(existsSync(file), rel(file)).toBe(true);
      const text = readText(file);
      const fm = skillFrontmatter(text);
      expect(fm.name, `${rel(file)} name`).toBe(s);
      expect(typeof fm.description === 'string' ? fm.description.length : 0, `${rel(file)} description`).toBeGreaterThan(40);
      expect(text.split('\n').length, `${rel(file)} stays short; move details to references/`).toBeLessThanOrEqual(SKILL_MAX_LINES);
    }
  });

  // Story 33.4: a skill that loads in Claude Code but can't be uploaded to claude.ai or Claude
  // Desktop (name and description limits) fails here, before anyone tries the upload.
  it('every skill meets the upload rules of claude.ai and Claude Desktop (name, description)', () => {
    const problems = skillFolders(skillsDir).flatMap((s) => skillUploadProblems(s, skillFrontmatter(readText(join(skillsDir, s, 'SKILL.md')))).map((p) => `${s}: ${p}`));
    expect(problems).toEqual([]);
  });

  it('plugin, marketplace entry, skill provenance and app carry the same version and name', () => {
    const app = readJson(join(REPO, 'package.json'));
    const plugin = readJson(join(PLUGIN, '.claude-plugin/plugin.json'));
    const market = readJson(join(REPO, '.claude-plugin/marketplace.json'));
    const entries = market.plugins as Array<Record<string, unknown>>;
    const entry = entries.find((p) => p.name === 'otlet');
    expect(market.name).toBe('otlet');
    expect(plugin.name).toBe('otlet');
    expect(entry?.source).toBe('./plugins/otlet');
    expect(plugin.version).toBe(app.version);
    expect(entry?.version).toBe(app.version);
    // The skill's prompt_template_id names the plugin version it shipped with.
    const writing = readText(join(skillsDir, 'otlet-research', 'references', 'writing.md'));
    const ids = [...writing.matchAll(/"prompt_template_id":\s*"([^"]+)"/g)].map((m) => m[1]);
    expect(ids).toEqual([`otlet/otlet-research@${String(app.version)}`]);
  });

  it('wires the server over HTTP with the URL and a sensitive token from user config', () => {
    const plugin = readJson(join(PLUGIN, '.claude-plugin/plugin.json'));
    const mcp = readJson(join(PLUGIN, '.mcp.json'));
    const servers = mcp.mcpServers as Record<string, { type: string; url: string; headers?: Record<string, string> }>;
    expect(Object.keys(servers)).toEqual([PLUGIN_SERVER_KEY]);
    const server = servers[PLUGIN_SERVER_KEY]!;
    expect(server.type).toBe('http');
    expect(server.url).toBe('${user_config.url}/mcp');
    expect(server.headers).toEqual({ Authorization: 'Bearer ${user_config.token}' });

    const config = plugin.userConfig as Record<string, Record<string, unknown>>;
    expect(config.url).toMatchObject({ type: 'string', required: true });
    expect(config.token).toMatchObject({ type: 'string', required: true, sensitive: true });
    const used = [...JSON.stringify(mcp).matchAll(/\$\{user_config\.([A-Za-z0-9_]+)\}/g)].map((m) => m[1]!);
    expect(used.filter((k) => !Object.hasOwn(config, k)), 'user_config keys used but not declared').toEqual([]);
  });

  it('holds no token, personal path or private address (plugin, guide, README and CHANGELOG)', () => {
    const files = [join(REPO, '.claude-plugin/marketplace.json'), ...pluginFiles, GUIDE, join(REPO, 'README.md'), join(REPO, 'CHANGELOG.md')].filter((p) => existsSync(p));
    const bad = files.flatMap((f) => sensitiveFindings(readText(f)).map((b) => `${rel(f)}: ${b}`));
    expect(bad).toEqual([]);
  });

  // Story 33.3: every skill's provenance names that skill and the plugin version it shipped with.
  it('finds prompt_template_id values written with a quoted or an unquoted key', () => {
    const text = [
      '{ "prompt_template_id": "otlet/a@1.0.0" }',
      "{ 'prompt_template_id': 'otlet/b@1.0.0' }",
      'prompt_template_id: otlet/c@1.0.0',
      '{ prompt_template_id = "otlet/d@1.0.0", model: "x" }',
      'prompt_template_id is named in prose, with no value',
    ].join('\n');
    expect(templateIds(text)).toEqual(['otlet/a@1.0.0', 'otlet/b@1.0.0', 'otlet/c@1.0.0', 'otlet/d@1.0.0']);
  });

  // Stories 33.2 and 33.3, one provenance check for every skill: each skill folder gives a
  // prompt_template_id (key quoted or not) naming that skill and the app version, and any
  // otlet/<skill>@<version> in a skill folder, prose included, names an existing skill and that
  // version (placeholders such as otlet/<skill>@<version> are skipped).
  it('each skill folder has a prompt_template_id naming its own skill and the app version, and every otlet/<skill>@<version> is real', () => {
    const version = String(readJson(join(REPO, 'package.json')).version);
    const skills = skillFolders(skillsDir);
    expect(skills.length).toBeGreaterThan(0);
    const wrong: string[] = [];
    const missing: string[] = [];
    for (const s of skills) {
      let own = 0;
      for (const file of walk(join(skillsDir, s)).filter((p) => p.endsWith('.md'))) {
        const text = readText(file);
        for (const id of templateIds(text)) {
          own += 1;
          if (id !== `otlet/${s}@${version}`) wrong.push(`${rel(file)}: provenance ${id} (expected otlet/${s}@${version})`);
        }
        for (const m of text.matchAll(/\botlet\/([a-z0-9-]+)@([0-9][^\s"'`),\]]*)/g)) {
          const [token, name, v] = [m[0], m[1]!, m[2]!.replace(/\.$/, '')];
          if (!skills.includes(name)) wrong.push(`${rel(file)}: ${token} (no skill ${name})`);
          if (v !== version) wrong.push(`${rel(file)}: ${token} (plugin version is ${version})`);
        }
      }
      if (own === 0) missing.push(s);
    }
    expect(missing, 'skill folders without a prompt_template_id').toEqual([]);
    expect(wrong, `use "otlet/<skill folder>@${version}"`).toEqual([]);
  });

  it('every skill the plugin docs name as a skill is a folder in plugins/otlet/skills', () => {
    const skills = new Set(skillFolders(skillsDir));
    const files = [...pluginFiles.filter((p) => p.endsWith('.md')), GUIDE].filter((p) => existsSync(p));
    const unknown = files.flatMap((f) =>
      skillMentions(readText(f))
        .filter((n) => !skills.has(n))
        .map((n) => `${rel(f)}: ${n}`),
    );
    expect(unknown).toEqual([]);
  });
});

/**
 * Story 33.2: the records skills (documents, photos, collections). The skills
 * name the tools of their workflow, so the guard above is not vacuous for them,
 * and the two records skills don't share trigger phrases. (Their provenance is
 * checked with every other skill's above.)
 */
describe('the records skills (Story 33.2)', () => {
  const skillsDir = join(PLUGIN, 'skills');
  const toolsIn = (skill: string) =>
    new Set(walk(join(skillsDir, skill)).filter((p) => p.endsWith('.md')).flatMap((p) => extractToolMentions(readText(p)).tools));

  it('document-to-evidence names the upload-to-citation tools', () => {
    const names = toolsIn('document-to-evidence');
    for (const t of [
      'upload_attachment', 'create_attachment', 'attach_to_entity', 'update_attachment_transcription', 'update_attachment_translation',
      'create_source', 'create_evidence', 'create_conclusion', 'update_conclusion', 'update_source_metadata',
    ]) {
      expect(names.has(t), t).toBe(true);
    }
  });

  it('photos-and-collections names the photo, album and collection tools', () => {
    const names = toolsIn('photos-and-collections');
    for (const t of [
      'find_photos', 'get_photo', 'update_photo', 'create_photo', 'list_albums', 'get_album', 'create_album', 'update_album_items',
      'list_collections', 'get_collection', 'create_collection', 'update_collection_items', 'update_source_metadata', 'update_source_people', 'get_source_people',
    ]) {
      expect(names.has(t), t).toBe(true);
    }
  });

  it('the records skills trigger on different phrases, and point back to otlet-research', () => {
    const records = ['document-to-evidence', 'photos-and-collections'];
    const useSentence = (s: string) => {
      const description = String(skillFrontmatter(readText(join(skillsDir, s, 'SKILL.md'))).description);
      const m = /\bUse (?:when|for|whenever)\b([^.]*)\./.exec(description);
      expect(m, `${s}: its description says when to use it ("Use when …" / "Use for …")`).not.toBeNull();
      return m![1]!.toLowerCase();
    };
    const triggers = (sentence: string) =>
      sentence
        .split(/,|;|\bor\b|\band\b/)
        .map((t) => t.trim())
        .filter((t) => t.length > 3);
    const [a, b] = records.map(useSentence) as [string, string];
    const contains = (sentence: string, phrase: string) =>
      new RegExp(`\\b${phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(sentence);
    const shared = [
      ...triggers(a).filter((t) => contains(b, t)).map((t) => `${records[0]} → ${records[1]}: "${t}"`),
      ...triggers(b).filter((t) => contains(a, t)).map((t) => `${records[1]} → ${records[0]}: "${t}"`),
    ];
    expect(triggers(a).length).toBeGreaterThanOrEqual(3);
    expect(triggers(b).length).toBeGreaterThanOrEqual(3);
    expect(shared, 'a trigger phrase in both records skills makes Claude pick between them at random').toEqual([]);
    for (const s of records) {
      expect(readText(join(skillsDir, s, 'SKILL.md')), `${s} links the method skill`).toContain('otlet-research');
    }
  });
});
