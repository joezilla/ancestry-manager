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
7. the Playwright checks at phone, tablet and desktop width.

The **image job** only starts when the tests pass. It:
1. builds `docker/Dockerfile` for `linux/amd64`, with the version from `git describe --tags --always`, e.g. `v1.5.0-12-gabc1234`;
2. runs [`docker/smoke.sh`](../../docker/smoke.sh) against the built image (a fresh install, the first-run setup through the API, a recreate, a graceful stop);
3. **only if that passes**, pushes the image to `ghcr.io/joezilla/ancestry-manager` and attaches a build provenance attestation.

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
3. Fast-forward `main` to `dev` and push. CI publishes `:latest`.
4. Unraid marks the container *update ready*. Back up `state/` first, then click **Update**.

## When a run fails

- **Test job red:** open the run, read the failing step and fix it on `dev`. Nothing is published, so Unraid keeps the previous image.
- **Smoke test red:** the image built but doesn't start or set up correctly, and nothing was pushed. The step's log ends with the container's last 40 log lines.
- **A flaky test:** *Re-run failed jobs* on the run page. If the same test fails twice, treat it as a real bug.
- **Audit red:** a runtime dependency has a high or critical advisory. See [Dependencies and updates](#dependencies-and-updates).
- **Push red:** usually a GHCR permission problem. The workflow needs `packages: write`, which it sets itself. Under *Settings → Actions → General*, workflow permissions must allow it.

## Dependencies and updates

Story 35.19.

- **Dependabot** ([`.github/dependabot.yml`](../../.github/dependabot.yml)) opens pull requests into `dev` once a week for npm packages (minor and patch updates grouped in one PR; each major on its own, to plan as a story), the Docker base image in `docker/Dockerfile`, and the GitHub Actions in `ci.yml`. Merge them like any other change: CI must be green.
- **Pinned actions.** Third-party actions (`pnpm/*`, `docker/*`) are pinned to a full commit SHA with the version in a comment (`uses: docker/login-action@<sha> # v3.7.0`), so a moved or hijacked tag can't change what runs with the registry token. GitHub's own `actions/*` stay on major tags. To bump one by hand, resolve the release's commit (`git ls-remote --tags https://github.com/<owner>/<action>.git`) and update both the SHA and the comment; Dependabot does the same.
- **Base image.** `node:24-trixie-slim` is a floating tag on purpose: every image build picks up Debian and Node security patches. Pinning it by digest would make builds reproducible but freeze those patches until someone bumps the pin.
- **Audit gate.** The test job runs `pnpm audit --prod --audit-level high`: a high or critical advisory in a runtime dependency fails the build. Moderate and low advisories, and advisories in dev-only tools, don't fail it; check them with `pnpm audit` and `pnpm why <package>`, and judge whether our code can reach them.
- **Fixing an advisory.** First upgrade the direct dependency that pulls it in (or refresh the lockfile if the parent's range already allows the patched version: `pnpm update -r <package> --depth Infinity`). Only when no patched parent exists, add a scoped override under `pnpm.overrides` in the root `package.json`, and note here why and when to drop it. `pnpm install` then `pnpm install --frozen-lockfile` to check the lockfile.
- **Current overrides.**
  - `@types/node: ^24.0.0`: the types match the Node 24 runtime.
  - `@fastify/static>glob: ^15.0.14`: `@fastify/static` 11.0.0 (its latest release) still asks for `glob ^14`, which has advisories GHSA-ph72-6qx5-m2gq and GHSA-w4g8-mp59-hhc3 (unreachable for us: it only globs with `wildcard: false`, and `static-spa.ts` sets `wildcard: true`). glob 15 keeps the API it uses. Drop the override once `@fastify/static` depends on glob 15.0.14 or later.

## Releasing a version tag (optional)

```bash
git tag -a v1.6.0 -m "v1.6.0" && git push origin v1.6.0
```

This publishes `:1.6.0` next to the branch tags, and later `git describe` versions count from it.

## Costs

The repository is public, so Actions minutes and GHCR storage for public images are free. A run takes about 10 minutes.
