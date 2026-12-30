import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Story 32.1 — the UI rules (docs/ui/ui-rules.md) are loaded into every BMAD
 * story/dev/review run and checked by lint where a machine can check them.
 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const RULES = 'file:{project-root}/docs/ui/ui-rules.md';

const hasPython = spawnSync('python3', ['-c', 'import tomllib']).status === 0;
const SKILLS = [
  ['bmad-agent-ux-designer', 'agent'],
  ['bmad-create-story', 'workflow'],
  ['bmad-dev-story', 'workflow'],
  ['bmad-code-review', 'workflow'],
] as const;

/** The team override as committed (`_bmad/custom/<skill>.toml`): works in CI, where `.claude/` is absent. */
function override(skill: string, key: 'agent' | 'workflow'): Record<string, unknown> {
  const py = `import json,sys,tomllib;print(json.dumps(tomllib.load(open(sys.argv[1],'rb')).get(sys.argv[2],{})))`;
  return JSON.parse(execFileSync('python3', ['-c', py, `_bmad/custom/${skill}.toml`, key], { cwd: ROOT, encoding: 'utf8' })) as Record<string, unknown>;
}
/** The fully merged block, as a BMAD run sees it (needs the skill installed under `.claude/skills/`). */
function resolved(skill: string, key: 'agent' | 'workflow'): Record<string, unknown> {
  const out = execFileSync('python3', ['_bmad/scripts/resolve_customization.py', '--skill', `.claude/skills/${skill}`, '--key', key], { cwd: ROOT, encoding: 'utf8' });
  return (JSON.parse(out) as Record<string, Record<string, unknown>>)[key] ?? {};
}
const installed = existsSync(path.join(ROOT, '.claude/skills/bmad-code-review/customize.toml'));

describe.skipIf(!hasPython)('BMAD runs load the UI rules (python3 ≥ 3.11 needed)', () => {
  it.each(SKILLS)('%s: the team override adds the rules file', (skill, key) => {
    expect(override(skill, key).persistent_facts).toEqual([RULES]);
  });

  it('code review is told to check web changes against the rules', () => {
    const steps = (override('bmad-code-review', 'workflow').activation_steps_append as string[]).join('\n');
    expect(steps).toMatch(/packages\/web/);
    expect(steps).toMatch(/docs\/ui\/ui-rules\.md/);
  });

  it.skipIf(!installed).each(SKILLS)('%s: merged with the base, project-context stays and the rules are added', (skill, key) => {
    const facts = resolved(skill, key).persistent_facts as string[];
    expect(facts).toContain(RULES);
    expect(facts).toContain('file:{project-root}/**/project-context.md');
  });
});

interface LintMessage {
  ruleId: string | null;
  severity: number;
  message: string;
}

/** Lint one snippet through the repo's own ESLint config, as if it lived at `file`. */
function lint(file: string, code: string): LintMessage[] {
  const r = spawnSync('npx', ['eslint', '--stdin', '--stdin-filename', file, '--format', 'json'], { cwd: ROOT, input: code, encoding: 'utf8' });
  const parsed = JSON.parse(r.stdout) as Array<{ messages: LintMessage[] }>;
  return parsed[0]?.messages ?? [];
}
const uiRuleHits = (msgs: LintMessage[]) => msgs.filter((m) => /ui-rules|voice-and-iconography/.test(m.message));

describe('lint checks the UI rules (errors since Story 32.6)', () => {
  const WEB = 'packages/web/src/features/zz/Sample.tsx';

  it('flags EntityLink without displayName, accepts it with one', () => {
    const bad = uiRuleHits(lint(WEB, `import { EntityLink } from '../../ui/EntityLink';\nexport const A = () => <EntityLink id="P-1" />;\n`));
    expect(bad).toHaveLength(1);
    expect(bad[0]!.severity).toBe(2);
    expect(bad[0]!.message).toMatch(/displayName/);
    const good = uiRuleHits(lint(WEB, `import { EntityLink } from '../../ui/EntityLink';\nexport const A = () => <EntityLink id="P-1" displayName="Karl" />;\n`));
    expect(good).toEqual([]);
  }, 60_000);

  it('flags useSearchParams outside useUrlState, not inside it', () => {
    const code = `import { useSearchParams } from 'react-router';\nexport function useX() { return useSearchParams(); }\n`;
    const bad = uiRuleHits(lint('packages/web/src/features/zz/use-x.ts', code));
    expect(bad).toHaveLength(1);
    expect(bad[0]!.message).toMatch(/useUrlState/);
    expect(uiRuleHits(lint('packages/web/src/ui/useUrlState.ts', code))).toEqual([]);
  }, 60_000);

  it('flags @mui/icons-material imports', () => {
    const bad = uiRuleHits(lint(WEB, `import PersonIcon from '@mui/icons-material/Person';\nexport const A = () => <PersonIcon />;\n`));
    expect(bad).toHaveLength(1);
    expect(bad[0]!.severity).toBe(2);
  }, 60_000);

  it('test files may render bare EntityLinks and set URLs', () => {
    const code = `import { useSearchParams } from 'react-router';\nimport { EntityLink } from '../../ui/EntityLink';\nexport const A = () => { useSearchParams(); return <EntityLink id="P-1" />; };\n`;
    expect(uiRuleHits(lint('packages/web/src/features/zz/Sample.test.tsx', code))).toEqual([]);
  }, 60_000);
});
