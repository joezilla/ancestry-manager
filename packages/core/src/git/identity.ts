/**
 * Story 27.4 — a commit's author, and the personal token it was made with.
 *
 * `viaToken` — `<token name> (<token id>)`, never the token's value — adds a
 * `Via-Token: …` trailer (spec §6.6), so `git log` shows which of a user's
 * tokens (agents) made a change; the id tells same-named tokens apart (27.4
 * review). Cleaned so it can't add a second trailer line.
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
  const name = identity?.viaToken?.replace(/[\x00-\x1F\x7F-\x9F\u200E\u200F\u202A-\u202E\u2066-\u2069]/g, ' ').trim().slice(0, 120);
  return name ? ['--trailer', `Via-Token: ${name}`] : [];
}
