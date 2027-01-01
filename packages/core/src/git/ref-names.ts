/**
 * Name rules for branches and snapshots, with no git call and no import from
 * the other git modules, so every module that checks a name (branches, branch
 * opening, snapshots, the refs sync) shares one copy without an import cycle.
 */

/** Branch names under these folders are the tag namespaces of ADR-P6: never a branch. */
export const RESERVED_BRANCH_PREFIX = /^(snap|discarded|merged)\//;

/** A snapshot's slug: lower-case letters, digits and dashes, 1–60 characters, no dash at either end. */
export const SNAPSHOT_SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,58}[a-z0-9])?$/;

/** The longest name of a branch the app makes (`validBranchName`). */
export const BRANCH_NAME_MAX = 100;

/**
 * The longest branch name a request may carry. It bounds the input only: git
 * has no length rule, and a branch made outside the app (the git CLI, another
 * clone) must stay reachable, so it is far above what the app makes
 * ({@link BRANCH_NAME_MAX}).
 */
export const BRANCH_NAME_INPUT_MAX = 1024;

/**
 * A branch name's shape, without git: exactly what `git check-ref-format
 * --branch` accepts (so every existing branch stays reachable: `ai/…`,
 * `work/<user>/…`, `hypo/…`, dots, non-ASCII letters and spaces, `@` and `#`
 * inside a name), which already refuses all revision syntax (`main~1`, `a..b`,
 * `@{1}`, `HEAD^`, `a:b`), plus `@` and `HEAD` alone, so a name from a request
 * never reaches git as a revision. Refused: ASCII control characters, space,
 * `~ ^ : ? * [ \\`, `..`, `@{`, `//`; a leading `-` or `/`; a component
 * starting with `.` or ending in `.lock`; a trailing `/` or `.`; more than
 * {@link BRANCH_NAME_INPUT_MAX} characters.
 */
export function isBranchNameShape(name: unknown): name is string {
  if (typeof name !== 'string' || name.length === 0 || name.length > BRANCH_NAME_INPUT_MAX || name === '@' || name === 'HEAD') return false;
  // Git refuses bytes below 0x20 (space included) and DEL; other Unicode (a no-break space, umlauts) is fine.
  // eslint-disable-next-line no-control-regex -- control characters are refused on purpose
  if (/[\x00-\x20\x7F~^:?*[\\]/.test(name)) return false;
  if (name.includes('..') || name.includes('@{') || name.includes('//')) return false;
  if (name.startsWith('-') || name.startsWith('/') || name.endsWith('/') || name.endsWith('.')) return false;
  return name.split('/').every((part) => part.length > 0 && !part.startsWith('.') && !part.endsWith('.lock'));
}

/**
 * The name of a branch that must already exist (diffing it, a snapshot of it,
 * a discarded tag, pushing it): git's own rule ({@link isBranchNameShape}), so
 * a long branch made outside the app is not locked out. Names the app creates
 * use `validBranchName` (at most {@link BRANCH_NAME_MAX} characters).
 */
export function existingBranchName(name: unknown): name is string {
  return isBranchNameShape(name);
}

/**
 * The part of `validBranchName` that needs no git: not empty, at most
 * {@link BRANCH_NAME_MAX} characters, no leading `-`, no whitespace.
 */
export function isNewBranchNameBasic(name: string): boolean {
  return !!name && name.length <= BRANCH_NAME_MAX && !name.startsWith('-') && !/\s/.test(name);
}
