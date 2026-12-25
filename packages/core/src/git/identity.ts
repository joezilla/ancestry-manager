/**
 * Story 27.4 — a commit's author, and the personal token it was made with.
 *
 * `viaToken` (the token's NAME, never its value) adds a `Via-Token: <name>`
 * trailer (spec §6.6), so `git log` shows which of a user's tokens (agents)
 * made a change. Cleaned so it can't add a second trailer line.
 */
export interface CommitIdentity {
  name: string;
  email: string;
  viaToken?: string;
}

/** `-c user.name=… -c user.email=…`, to put before `commit`. */
export function identityConfigArgs(identity: CommitIdentity | undefined): string[] {
  return identity ? ['-c', `user.name=${identity.name}`, '-c', `user.email=${identity.email}`] : [];
}

/** `--trailer "Via-Token: <name>"`, to put after `commit` (before any `--` pathspec). */
export function viaTokenTrailerArgs(identity: CommitIdentity | undefined): string[] {
  // eslint-disable-next-line no-control-regex
  const name = identity?.viaToken?.replace(/[\x00-\x1F\x7F]/g, ' ').trim().slice(0, 64);
  return name ? ['--trailer', `Via-Token: ${name}`] : [];
}
