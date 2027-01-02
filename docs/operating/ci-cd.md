# CI/CD: tests, images, updates

Story 28.8. GitHub Actions tests every change and publishes the server image to the GitHub Container Registry (GHCR). Unraid pulls new images with its normal Docker update button (see [`unraid.md`](unraid.md)).

## What runs when

The workflow is [`.github/workflows/ci.yml`](../../.github/workflows/ci.yml).

| Event | Test job | Image job | Image tags published |
|---|---|---|---|
| Pull request | yes | no | none |
| Push to `dev` | yes | yes | `dev`, `sha-<short>` |
| Push to `main` | yes | yes | `latest`, `main`, `sha-<short>` |
| Push of a tag `v1.2.3` | yes | yes | `1.2.3` |
| Manual run (*Actions → CI → Run workflow*) | yes | yes | as for the branch you pick |

The **test job** runs on Node 24 with the pinned pnpm, in this order:
1. `pnpm install --frozen-lockfile`;
2. `pnpm audit --prod --audit-level high` (see [Dependencies and updates](#dependencies-and-updates));
3. `pnpm build`;
4. `pnpm typecheck`;
5. `pnpm lint`;
6. the full vitest suite;
7. the Playwright checks (at most 20 minutes for this step; the whole job at most 40): one Chromium run per project in `packages/web/playwright.config.ts` — `phone` (390 px), `small-tablet` (600 px), `tablet` (768 px) and `desktop` (1280 px) run every spec, and `phone-360` (360 px) runs only the specs tagged `@narrow`. The checks run against a scratch archive with invented records, served by `e2e/serve.mjs` in an isolated environment (its own temporary config, state and blob folders, never the owner's settings); on CI a failing spec is retried once, and every spec names what it creates per project and try, so a retry can pass.

The **image job** only starts when the tests pass. It:
1. builds `docker/Dockerfile` for `linux/amd64`, with the version from `git describe --tags --always`, e.g. `v1.5.0-12-gabc1234`;
2. runs [`docker/smoke.sh`](../../docker/smoke.sh) against the built image (a fresh install, the first-run setup through the API, ffprobe metadata for an uploaded WAV, a recreate, a graceful stop);
3. **only if that passes**, pushes the image to `ghcr.io/joezilla/otlet` and, with the same tags, to the old name `ghcr.io/joezilla/ancestry-manager` (kept for servers set up before the rename, until the CHANGELOG says it stops; see [moving to Otlet](moving-to-otlet.md)), and attaches a build provenance attestation to each.

A newer push to the same branch cancels a run that's still going.

## Image tags

| Tag | Meaning | Use it for |
|---|---|---|
| `latest` | The newest `main` that passed | Unraid, normally |
| `dev` | The newest `dev` that passed | Trying a change on the box before it reaches `main` |
| `sha-abc1234` | One exact commit | Rolling back, or pinning |
| `1.2.3` | A release tag | Milestones (optional) |

The app shows its version (for example `v1.5.0-12-gabc1234`) in `/api/health` and in Settings.

## The release flow

1. Work on `dev` and push. CI tests it and publishes `:dev`.
2. Optionally, try `:dev` on Unraid: edit the container and change the tag to `:dev`.
3. Open a pull request from `dev` to `main` (`gh pr create --base main --head dev`) and merge it with **Create a merge commit** once the `Test` check is green (`main` is protected: no direct or force pushes; a rebase or squash merge would rewrite the SHAs and make `dev` diverge). CI publishes `:latest`.
4. Unraid marks the container *update ready*. Back up `state/` first, then click **Update**.

## When a run fails

- **Test job red:** open the run, read the failing step and fix it on `dev`. Nothing is published, so Unraid keeps the previous image.
- **Smoke test red:** the image built but doesn't start or set up correctly, and nothing was pushed. The step's log ends with the container's last 40 log lines.
- **A flaky test:** *Re-run failed jobs* on the run page. If the same test fails twice, treat it as a real bug.
- **Audit red:** a runtime dependency has a high or critical advisory. See [Dependencies and updates](#dependencies-and-updates).
- **Push red:** usually a GHCR permission problem. The workflow needs `packages: write`, which it sets itself. Under *Settings → Actions → General*, workflow permissions must allow it.

## Dependencies and updates

Story 35.19.

- **Dependabot** ([`.github/dependabot.yml`](../../.github/dependabot.yml)) opens pull requests into `dev` once a week for npm packages and for the GitHub Actions in `ci.yml` (for each, minor and patch updates grouped in one PR; each major on its own, to plan as a story). Merge them like any other change: CI must be green.
  - **Docker:** there is an entry for `docker/Dockerfile`, but the Dockerfile names its base image through `ARG NODE_IMAGE` (`FROM ${NODE_IMAGE}`), which Dependabot may not resolve, so don't count on PRs from it. Node majors are ignored there on purpose (the app is pinned to Node 24).
  - **Security updates:** if Dependabot security updates are turned on in the repository settings, those PRs ignore `target-branch` and open against `main`. Don't merge one into `main`: `main` would then have commits `dev` lacks. Apply the same bump on `dev` (or wait for the weekly PR) and close it.
- **Pinned actions.** Third-party actions (`pnpm/*`, `docker/*`) are pinned to a full commit SHA with the version in a comment (`uses: docker/login-action@<sha> # v3.7.0`), so a moved or hijacked tag can't change what runs with the registry token. GitHub's own `actions/*` stay on major tags. To bump one by hand, resolve the release's commit (`git ls-remote --tags https://github.com/<owner>/<action>.git`) and update both the SHA and the comment; Dependabot does the same.
- **Base image.** `node:24-trixie-slim` is a floating tag on purpose: every image build picks up Debian and Node security patches. Pinning it by digest would make builds reproducible but freeze those patches until someone bumps the pin.
- **Audit gate.** The test job runs `pnpm audit --prod --audit-level high`: a high or critical advisory in a runtime dependency fails the build. Moderate and low advisories, and advisories in dev-only tools, don't fail it; check them with `pnpm audit` and `pnpm why <package>`, and judge whether our code can reach them. The step tries three times (15 s apart, at most 5 minutes), so a short registry outage doesn't fail the run; if the registry stays down, *Re-run failed jobs* later.
- **Waiving an advisory.** When a high advisory has no fix yet and our code can't reach it, list its GHSA id under `pnpm.auditConfig.ignoreGhsas` in the root `package.json` (for example `"auditConfig": { "ignoreGhsas": ["GHSA-xxxx-xxxx-xxxx"] }`), note it under *Current overrides* below with the reason, and remove it once a fix ships.
- **Fixing an advisory.** First upgrade the direct dependency that pulls it in (or refresh the lockfile if the parent's range already allows the patched version: `pnpm update -r <package> --depth Infinity`). Only when no patched parent exists, add a scoped override under `pnpm.overrides` in the root `package.json`, and note here why and when to drop it. `pnpm install` then `pnpm install --frozen-lockfile` to check the lockfile.
- **Current overrides.**
  - `@types/node: ^24.0.0`: the types match the Node 24 runtime. Without it, a package with a loose `@types/node` range (as `@types/fluent-ffmpeg` had) pulls in a newer major, and two incompatible `vite` type instances break the typecheck (details in `pnpm-workspace.yaml`).
  - `@fastify/static>glob: ^15.0.14`: `@fastify/static` 11.0.0 (its latest release) still asks for `glob ^14`, which has advisories GHSA-ph72-6qx5-m2gq and GHSA-w4g8-mp59-hhc3 (unreachable for us: it only globs with `wildcard: false`, and `static-spa.ts` sets `wildcard: true`). glob 15 keeps the API it uses (a test in `static-spa.test.ts` runs `@fastify/static` with `wildcard: false` to prove it). Drop the override once `@fastify/static` depends on glob 15.0.14 or later.

## Releasing a version tag (optional)

```bash
git tag -a v3.0.0 -m "v3.0.0" && git push origin v3.0.0
```

This publishes `:3.0.0` next to the branch tags, and later `git describe` versions count from it.

## Costs

The repository is public, so Actions minutes and GHCR storage for public images are free. A run takes about 10 minutes.
