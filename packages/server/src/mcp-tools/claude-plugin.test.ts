import { describe, expect, it } from 'vitest';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDefaultRegistry } from '../operations/index.js';
import { MCP_SERVER_NAME } from '../mcp.js';
import { buildToolTable } from './tool-table.js';

/**
 * Story 33.1: the Claude plugin (plugins/otlet/) stays in step with the server.
 *
 * Every tool a skill, a reference file, the plugin README or the plugin guide
 * names must be a tool the server really publishes (the tool table is the
 * source of `tools/list`, pinned by server.integration.test.ts and
 * __snapshots__/tools-list.json). Skills name tools by their bare server name
 * in backticks (`get_entity`); the one full form allowed is the plugin's own
 * prefix, mcp__plugin_otlet_otlet__<tool>.
 */

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
const PLUGIN = join(REPO, 'plugins', 'otlet');
const GUIDE = join(REPO, 'docs', 'operating', 'claude-plugin.md');
/** How Claude Code names a plugin's MCP tools: mcp__plugin_<plugin>_<server>__<tool>. */
const PLUGIN_TOOL_PREFIX = `mcp__plugin_otlet_${MCP_SERVER_NAME}__`;
const SKILL_MAX_LINES = 150;

const TOOL_NAMES: readonly string[] = buildToolTable(buildDefaultRegistry()).map((e) => e.def.name);

interface ToolMentions {
  /** Tool names as written (bare or with the plugin prefix removed). */
  tools: string[];
  /** Full MCP names with a prefix other than the plugin's (e.g. mcp__ancestry__search). */
  foreign: string[];
}

/**
 * Pull the tool names out of Markdown. A tool mention is
 * - a full name with the plugin prefix (mcp__plugin_otlet_otlet__get_entity), or
 * - a backticked snake_case identifier at the start of a code span whose first
 *   word is a tool verb (`get_…`, `update_…`, `add_todo { … }`), or one of the
 *   one-word tools (`search`, `query`).
 * Argument names (`person_id`, `_request_id`, `back_text`) don't start with a
 * verb (or end in _id / _ids, like bulk_request_id) and are not mentions.
 * Any other mcp__…__ name is reported as foreign.
 */
function extractToolMentions(markdown: string, toolNames: readonly string[] = TOOL_NAMES): ToolMentions {
  const verbs = new Set(toolNames.filter((n) => n.includes('_')).map((n) => n.split('_')[0]!));
  const singles = new Set(toolNames.filter((n) => !n.includes('_')));
  const tools = new Set<string>();
  const foreign = new Set<string>();
  for (const m of markdown.matchAll(/\bmcp__([A-Za-z0-9_-]+?)__([a-z][a-z0-9_]*)/g)) {
    if (`mcp__${m[1]}__` === PLUGIN_TOOL_PREFIX) tools.add(m[2]!);
    else foreign.add(m[0]);
  }
  for (const m of markdown.matchAll(/`([a-z][a-z0-9_]*)/g)) {
    const name = m[1]!;
    // No tool ends in _id/_ids; arguments such as bulk_request_id do.
    if (name.startsWith('mcp__') || /_ids?$/.test(name)) continue;
    const verb = name.split('_')[0]!;
    if ((name.includes('_') && verbs.has(verb)) || singles.has(name)) tools.add(name);
  }
  return { tools: [...tools].sort(), foreign: [...foreign].sort() };
}

function walk(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

const rel = (p: string) => relative(REPO, p);
const readJson = (p: string) => JSON.parse(readFileSync(p, 'utf8')) as Record<string, unknown>;

describe('extractToolMentions', () => {
  const names = ['get_entity', 'add_todo', 'search', 'request_branch_review', 'list_todos'];

  it('finds backticked tool names, with or without arguments after them', () => {
    const md = 'Read with `get_entity`, then `add_todo { subject, kind }`; `search` first.';
    expect(extractToolMentions(md, names).tools).toEqual(['add_todo', 'get_entity', 'search']);
  });

  it('finds the plugin-prefixed full names', () => {
    expect(extractToolMentions('call mcp__plugin_otlet_otlet__list_todos', names).tools).toEqual(['list_todos']);
  });

  it('ignores argument names and plain words', () => {
    const md = 'Pass `_request_id`, `person_id`, `request_id`, `add_ids`, `back_text`, `branch`, `status: "done"` and `surety: medium`.';
    expect(extractToolMentions(md, names)).toEqual({ tools: [], foreign: [] });
  });

  it('reports a misspelt tool under a known verb, so the guard can fail on it', () => {
    expect(extractToolMentions('use `get_person`', names).tools).toEqual(['get_person']);
  });

  it('reports other MCP prefixes as foreign', () => {
    const md = 'old: mcp__ancestry__search and mcp__otlet__get_entity';
    expect(extractToolMentions(md, names)).toEqual({ tools: [], foreign: ['mcp__ancestry__search', 'mcp__otlet__get_entity'] });
  });
});

describe('the Claude plugin (plugins/otlet) agrees with the server', () => {
  const markdown = [...walk(PLUGIN).filter((p) => p.endsWith('.md')), GUIDE].filter((p) => existsSync(p));
  const skillsDir = join(PLUGIN, 'skills');

  it('has its files where the plugin docs say', () => {
    for (const p of [join(REPO, '.claude-plugin/marketplace.json'), join(PLUGIN, '.claude-plugin/plugin.json'), join(PLUGIN, '.mcp.json'), join(PLUGIN, 'README.md'), GUIDE]) {
      expect(existsSync(p), rel(p)).toBe(true);
    }
  });

  it('names only tools the server publishes, by their bare or plugin-prefixed name', () => {
    const unknown: string[] = [];
    const foreign: string[] = [];
    for (const file of markdown) {
      const found = extractToolMentions(readFileSync(file, 'utf8'));
      for (const t of found.tools) if (!TOOL_NAMES.includes(t)) unknown.push(`${rel(file)}: ${t}`);
      for (const f of found.foreign) foreign.push(`${rel(file)}: ${f}`);
    }
    expect(unknown, 'tools the server does not have (renamed or misspelt?)').toEqual([]);
    expect(foreign, `use the bare tool name or ${PLUGIN_TOOL_PREFIX}<tool>`).toEqual([]);
  });

  it('the research skill actually names tools (the guard is not vacuous)', () => {
    const skill = join(skillsDir, 'otlet-research');
    const names = new Set(walk(skill).filter((p) => p.endsWith('.md')).flatMap((p) => extractToolMentions(readFileSync(p, 'utf8')).tools));
    for (const t of ['start_batch', 'end_batch', 'add_todo', 'list_todos', 'approve_staged_write', 'bulk_approve_staged_writes', 'get_tree_quality', 'open_branch']) {
      expect(names.has(t), t).toBe(true);
    }
  });

  it('every skill has a short SKILL.md whose name matches its folder and which has a description', () => {
    const skills = readdirSync(skillsDir).filter((d) => statSync(join(skillsDir, d)).isDirectory());
    expect(skills).toContain('otlet-research');
    for (const s of skills) {
      const file = join(skillsDir, s, 'SKILL.md');
      expect(existsSync(file), rel(file)).toBe(true);
      const text = readFileSync(file, 'utf8');
      const fm = /^---\n([\s\S]*?)\n---\n/.exec(text)?.[1] ?? '';
      expect(/^name: (.+)$/m.exec(fm)?.[1]?.trim(), `${rel(file)} name`).toBe(s);
      expect((/^description: (.+)$/m.exec(fm)?.[1] ?? '').length, `${rel(file)} description`).toBeGreaterThan(40);
      expect(text.split('\n').length, `${rel(file)} stays short; move details to references/`).toBeLessThanOrEqual(SKILL_MAX_LINES);
    }
  });

  it('plugin, marketplace entry and app carry the same version and name', () => {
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
  });

  it('wires the server over HTTP with the URL and a sensitive token from user config', () => {
    const plugin = readJson(join(PLUGIN, '.claude-plugin/plugin.json'));
    const mcp = readJson(join(PLUGIN, '.mcp.json'));
    const servers = mcp.mcpServers as Record<string, { type: string; url: string; headers?: Record<string, string> }>;
    expect(Object.keys(servers)).toEqual([MCP_SERVER_NAME]);
    const server = servers[MCP_SERVER_NAME]!;
    expect(server.type).toBe('http');
    expect(server.url).toBe('${user_config.url}/mcp');
    expect(server.headers).toEqual({ Authorization: 'Bearer ${user_config.token}' });

    const config = plugin.userConfig as Record<string, Record<string, unknown>>;
    expect(config.url).toMatchObject({ type: 'string', required: true });
    expect(config.token).toMatchObject({ type: 'string', required: true, sensitive: true });
    const used = [...JSON.stringify(mcp).matchAll(/\$\{user_config\.([A-Za-z0-9_]+)\}/g)].map((m) => m[1]!);
    expect(used.filter((k) => !Object.hasOwn(config, k)), 'user_config keys used but not declared').toEqual([]);
  });

  it('holds no token, personal path or private address', () => {
    const files = [join(REPO, '.claude-plugin/marketplace.json'), ...walk(PLUGIN), GUIDE].filter((p) => existsSync(p));
    const bad: string[] = [];
    for (const f of files) {
      const text = readFileSync(f, 'utf8');
      if (/\bamt_[A-Za-z0-9_-]{8,}/.test(text)) bad.push(`${rel(f)}: personal token`);
      if (/\b[0-9a-f]{32,}\b/i.test(text)) bad.push(`${rel(f)}: long hex string (a token?)`);
      if (/\/Users\/[a-z]|\/home\/[a-z]|C:\\Users\\/i.test(text)) bad.push(`${rel(f)}: personal path`);
      if (/\b(?:10|192\.168|172\.(?:1[6-9]|2\d|3[01]))\.\d+\.\d+/.test(text)) bad.push(`${rel(f)}: private address`);
    }
    expect(bad).toEqual([]);
  });
});
