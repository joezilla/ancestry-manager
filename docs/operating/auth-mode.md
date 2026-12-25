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

> The web app's login, setup and user screens arrive with Story 27.7. Until then, auth mode is used through the API and the `auth:*` commands; keep local mode for everyday use.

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

## MCP

`/mcp` keeps its token from Story 11.4 (`MCP_HTTP_TOKEN` or the Settings screen) in both modes for now. If the server is reachable from the network and no MCP token is set, only this machine may use `/mcp`. Personal tokens per user arrive with Story 27.4.
