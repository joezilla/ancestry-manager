/**
 * What a skill's frontmatter must satisfy to be uploaded to claude.ai or
 * Claude Desktop (Customize → Skills), as well as to load in Claude Code.
 * From the Agent Skills specification and Anthropic's skill docs:
 *
 * - `name`: lowercase letters, digits and single hyphens, at most 64
 *   characters, the same as the skill's folder name;
 * - `description`: a string of at most 1,024 characters;
 * - and, as the Claude API's skill rules add, no XML tags in the description
 *   (checked strictly: no `<` or `>` at all) and no reserved word
 *   ("anthropic", "claude") in the name.
 *
 * Used by `plugin:skill-zips`, which refuses to package a skill that breaks
 * them; its test runs them over the real plugin, so CI fails first.
 */

export const SKILL_NAME_MAX = 64;
export const SKILL_DESCRIPTION_MAX = 1024;
const NAME_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const RESERVED = ['anthropic', 'claude'] as const;

/** Problems with one skill's frontmatter; empty when it can be uploaded. */
export function skillUploadProblems(folder: string, frontmatter: Record<string, unknown>): string[] {
  const problems: string[] = [];
  const { name, description } = frontmatter;
  if (name === undefined || name === null || name === '') {
    problems.push('name is missing');
  } else if (typeof name !== 'string') {
    problems.push(`name must be a string (it is ${typeof name})`);
  } else {
    if (name !== folder) problems.push(`name "${name}" differs from its folder "${folder}"`);
    if (name.length > SKILL_NAME_MAX) problems.push(`name is ${name.length} characters (at most ${SKILL_NAME_MAX})`);
    if (!NAME_PATTERN.test(name)) problems.push(`name "${name}" may only use lowercase letters, digits and single hyphens`);
  }
  if (description === undefined || description === null || (typeof description === 'string' && description.trim() === '')) {
    problems.push('description is missing');
  } else if (typeof description !== 'string') {
    problems.push(`description must be a string (it is ${typeof description}; quote it in the frontmatter)`);
  } else {
    if (description.length > SKILL_DESCRIPTION_MAX) problems.push(`description is ${description.length} characters (at most ${SKILL_DESCRIPTION_MAX})`);
    if (/[<>]/.test(description)) problems.push('description contains < or > (the upload allows no XML tags, and this check refuses both signs to be safe); reword it');
  }
  if (typeof name === 'string') {
    for (const word of RESERVED) if (name.includes(word)) problems.push(`name contains the reserved word "${word}"`);
  }
  return problems;
}
