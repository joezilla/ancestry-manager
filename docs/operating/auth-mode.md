# Auth mode: users, logins and roles

*Story 27.2. Design: ADR-P4 in `_bmad-output/planning-artifacts/architecture.md`; contract: `docs/design/identity-access-spec.md`.*

By default the app runs in **local mode**: one user, no login, bound to `127.0.0.1`. Nothing in this page applies to local mode, and turning auth mode on is optional.

**Auth mode** adds users with three roles. Everyone with an account can see everything; the role decides what they can change.

| Role | Can |
|---|---|
| owner | everything, including managing users, settings and storage maintenance |
| editor | read, propose changes, approve and reject |
| viewer | read everything, change nothing |

Every route and MCP tool is checked against one permission table (`packages/server/src/auth/permissions.ts`). In auth mode each change is committed with the acting user as git author (`display name <commit email>`), proposals record who proposed them, and approvals and rejections record who decided (`decided_by` in the commit), so `git log` shows who changed what. In local mode commits keep the configured identity, as before.

### In the web app

In auth mode the browser shows:

- **Log in** (`/login`). After logging in you return to the page you were on. A temporary password leads to **Choose a new password** (`/account/password`) first.
- **First-owner setup** (`/setup`), while no owner exists. Enter the code from the server's terminal.
- **The account menu** (the initials button, top right): your name and role, *Personal tokens*, *Change password*, *Log out*, *Log out everywhere*. Owners also get *Users and activity*. Pages your role can't use are not listed. Viewers see no edit, approve or upload buttons, and write-only pages say "You don't have access". If the server doesn't confirm a log out, the app says so and keeps you signed in.
- **Settings** (`/settings`), for everyone: *Your account* (tokens, password). The MCP panel is owner-only; in auth mode it points to personal tokens.
- If the app can't reach the server when it starts, it says so and offers *Retry*; it never falls back to local mode by itself.
- **Users and activity** (`/settings/users`, owners): add users (optional email and commit email; the temporary password is shown once and its dialog closes only with *Done*), change roles, disable or enable, reset passwords (which also revokes their tokens), unlock, delete, and the activity log (when, who, what, target). Your own row offers only *Change password*: another owner manages your account.
- **Personal tokens** (`/settings/tokens`): create (your password is asked again; scopes limited to your role; "never expires" only for owners), copy once, revoke. Owners can see and revoke everyone's.

In local mode none of this appears: the app looks exactly as before.

## Turning it on

```sh
ANCESTRY_AUTH=on pnpm dev        # or [auth] enabled = true in .ancestry-manager.toml
```

On the first start with no users, the server prints a one-time code to its terminal:

```
Auth setup: open /setup and enter code XXXX-XXXX (valid until an owner exists)
```

Until an owner exists, every API call except setup answers `503 setup-required`. The code lives only in memory: restarting makes a new one, and it stops working once an owner exists.

Setup stays open until an **owner** exists (a user with another role doesn't close it). On a server without a browser, create the owner from the shell instead (this works while the server is running); `auth:add-user` refuses another role until an owner exists:

```sh
pnpm auth:add-user --repo ~/src/my-tree-data --username joe --role owner
```

## Logging in and the API

- `POST /api/auth/login {"username","password"}` sets an `amt_session` cookie (HttpOnly, SameSite=Lax; Secure on https) and returns a `csrf_token`.
- Every request that changes something must send that token as `X-CSRF-Token` **and** come from the same origin (an `Origin` header equal to the app's address, or `Sec-Fetch-Site: same-origin`).
- A login lasts 7 days without use and 30 days at most (`ANCESTRY_SESSION_IDLE_DAYS`, `ANCESTRY_SESSION_MAX_DAYS`).
- Five wrong passwords from one address lock that account **for that address** for 15 minutes; the person can still log in from elsewhere, and a stranger can't lock you out. One address may try 20 logins per 15 minutes. Wrong current passwords when changing a password count the same way.
- New users and password resets get a 16-character temporary password, which must be changed at the first login.

The owner manages users with `GET|POST /api/users`, `PATCH|DELETE /api/users/:id`, `POST /api/users/:id/reset_password` and `POST /api/users/:id/unlock`. The activity log is at `GET /api/audit`. There must always be at least one active owner.

## If you are locked out

```sh
pnpm auth:set-password --repo ~/src/my-tree-data --username joe
```

This sets a new password, clears the lock and ends that user's logins.

## Behind a reverse proxy (hosting)

```sh
ANCESTRY_AUTH=on
ANCESTRY_TRUST_PROXY=127.0.0.1          # the proxy's address(es): IPs or CIDRs, comma-separated
ANCESTRY_PUBLIC_ORIGIN=https://tree.example.com
```

- `X-Forwarded-For` and `X-Forwarded-Proto` are trusted only from those addresses.
- A proxy setting without auth mode is refused at startup, because behind a proxy every request looks local.
- In auth mode everyone logs in, including from the machine itself.
- With `ANCESTRY_PUBLIC_ORIGIN` set, open the app at that address: requests that change something from any other address (such as `http://127.0.0.1:3000`) are refused as cross-site.
- If the app is reachable on the network without https, the server warns at startup: passwords would cross the network unencrypted.

## Where the data lives

Users, logins and the activity log are in `<data repo>/.ancestry-manager-state/auth.db` (file mode 0600). It is never committed, it is not part of `backup:export`, and rebuilding the index never touches it. After restoring a backup on a new machine, create the users again.

## Personal tokens (MCP and the API)

In auth mode every AI agent or script uses a **personal token** of the person it works for. It can do what that person's role allows, limited further by the token's scopes:

| Scope | Allows |
|---|---|
| `read` | reading everything, including the review queue and to-dos |
| `write` | proposing changes and direct edits (owner and editor tokens only) |
| `approve` | approving and rejecting proposals (owner and editor tokens only) |

A token never manages users, tokens, share links or settings, never runs storage maintenance and never exports. If its user is demoted, the token narrows on the next request; if the user is disabled or the token revoked or expired, it stops working at once.

- **Create:** `POST /api/tokens {"name": "Claude Desktop", "scopes": ["read","write"], "expires_days": 90, "current_password": "…"}` when logged in (your password is asked again), or `pnpm auth:create-token --repo … --username … --name … --scopes read,write`. The token (`amt_…`) is shown once; only its last 4 characters are kept for display. Expiry: 30, 90 (default) or 365 days; only owners may choose `none`. A token can't be granted more than your role allows (a viewer: `read` only). At most 20 active tokens per user.
- **List / revoke:** `GET /api/tokens`, `DELETE /api/tokens/:id` (owners can list all with `?all=1` and revoke anyone's), or `auth:list-tokens` / `auth:revoke-token`.
- **Use:** send `Authorization: Bearer amt_…`. For an MCP client such as Claude Desktop, configure the `/mcp` URL with that header. Token requests don't need the CSRF token. Only the `Bearer` scheme counts: other `Authorization` headers (for example a proxy's HTTP Basic login) are ignored, and the login cookie applies.
- **Password resets:** resetting someone's password (by the owner, or `auth:set-password`) also revokes all their tokens, and a user's tokens don't work while a temporary password is pending.
- **In git:** changes made with a token are authored by its user and carry a `Via-Token: <token name> (<token id>)` line, so you can tell which agent did what. This needs git 2.32 or newer (the server warns at startup otherwise).

### Moving from the shared token

In **local mode** nothing changes: `/mcp` keeps the Story 11.4 token (`MCP_HTTP_TOKEN` or the Settings screen).

When **auth mode** is turned on, `/mcp` requires a personal token:
- A token made on the Settings screen becomes the owner's token "Imported shared token" automatically (at startup, right after setup creates the owner, or when an owner is re-enabled), so existing MCP clients keep working with the same value. It has owner power (read, write, approve) and no expiry, and the server logs a warning: replace it with a personal token and revoke it (`auth:list-tokens`, `auth:revoke-token`). The old value stays in the Settings file, so if you turn auth mode off again, local mode keeps working with it.
- `MCP_HTTP_TOKEN` is refused at startup: create a personal token and use it instead.
- The Settings screen no longer makes or removes a shared token.
