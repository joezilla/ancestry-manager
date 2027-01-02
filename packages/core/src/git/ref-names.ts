/**
 * Name rules for branches and snapshots, with no git call and no import from
 * the other git modules, so every module that checks a name (branches, branch
 * opening, snapshots, the refs sync) shares one copy without an import cycle.
 */

/** The branch every other branch is measured against. */
export const MAIN_BRANCH = 'main';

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
 * The longest tag or ref name a request may carry: a branch name of
 * {@link BRANCH_NAME_INPUT_MAX} plus the `discarded/` or `merged/` folder and
 * the `/<time>` suffix the app adds (35 characters at most, 44 with the
 * `-<sha>` a migrated tag may get), so the tag of any reachable branch stays
 * reachable too.
 */
export const TAG_NAME_INPUT_MAX = BRANCH_NAME_INPUT_MAX + 64;

/**
 * The longest branch name (UTF-8 bytes) the refs backup sends. Hosts and
 * their filesystems keep refs as files; a longer name is reported once as a
 * name to change instead of being refused by the remote on every run.
 */
export const PUSH_NAME_MAX_BYTES = 255;

/** The longest path component (UTF-8 bytes) a loose ref or tag can have on common filesystems. */
const REF_COMPONENT_MAX_BYTES = 255;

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
  return refNameShape(name, BRANCH_NAME_INPUT_MAX);
}

/** A tag name's shape: the branch rule ({@link isBranchNameShape}) up to {@link TAG_NAME_INPUT_MAX} characters. */
export function isTagNameShape(name: unknown): name is string {
  return refNameShape(name, TAG_NAME_INPUT_MAX);
}

function refNameShape(name: unknown, max: number): name is string {
  if (typeof name !== 'string' || name.length === 0 || name.length > max || name === '@' || name === 'HEAD') return false;
  // Git refuses bytes below 0x20 (space included) and DEL; other Unicode (a no-break space, umlauts) is fine.
  // eslint-disable-next-line no-control-regex -- control characters are refused on purpose
  if (/[\x00-\x20\x7F~^:?*[\\]/.test(name)) return false;
  if (name.includes('..') || name.includes('@{') || name.includes('//')) return false;
  if (name.startsWith('-') || name.startsWith('/') || name.endsWith('/') || name.endsWith('.')) return false;
  return name.split('/').every((part) => part.length > 0 && !part.startsWith('.') && !part.endsWith('.lock'));
}

/**
 * The name of a branch that must already exist (diffing it, a snapshot of it,
 * merging or updating it): git's own rule ({@link isBranchNameShape}), so a
 * long branch made outside the app is not locked out. A name longer than
 * {@link BRANCH_NAME_MAX} must also keep each `/` part within 255 UTF-8 bytes:
 * the tags and refs made under it (`merged/<name>/…`, a pushed copy) are files,
 * and a longer part could only fail half-way. Names the app creates use
 * `validBranchName` (at most {@link BRANCH_NAME_MAX} characters).
 */
export function existingBranchName(name: unknown): name is string {
  return isBranchNameShape(name) && partsFit(name);
}

/** Short names as before; a longer one keeps each `/` part within {@link REF_COMPONENT_MAX_BYTES}. */
function partsFit(name: string): boolean {
  return name.length <= BRANCH_NAME_MAX || name.split('/').every((part) => Buffer.byteLength(part, 'utf8') <= REF_COMPONENT_MAX_BYTES);
}

/**
 * A discarded tag's name (`discarded/<branch>/<time>`): the tag rule
 * ({@link isTagNameShape}, which leaves room for the folder and the time), so
 * the tag of every reachable branch can be looked up.
 */
export function existingDiscardedTagName(tag: unknown): tag is string {
  return isTagNameShape(tag) && tag.startsWith('discarded/') && partsFit(tag);
}

/**
 * A local branch the refs backup sends: an existing branch name
 * ({@link existingBranchName}) of at most {@link PUSH_NAME_MAX_BYTES} bytes.
 */
export function pushableBranchName(name: unknown): name is string {
  return existingBranchName(name) && Buffer.byteLength(name, 'utf8') <= PUSH_NAME_MAX_BYTES;
}

/**
 * The part of `validBranchName` that needs no git: not empty, at most
 * {@link BRANCH_NAME_MAX} characters, no leading `-`, no whitespace.
 */
export function isNewBranchNameBasic(name: string): boolean {
  return !!name && name.length <= BRANCH_NAME_MAX && !name.startsWith('-') && !/\s/.test(name);
}
