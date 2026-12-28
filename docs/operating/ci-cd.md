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
2. `pnpm build`;
3. `pnpm typecheck`;
4. `pnpm lint`;
5. the full vitest suite.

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
- **Push red:** usually a GHCR permission problem. The workflow needs `packages: write`, which it sets itself. Under *Settings → Actions → General*, workflow permissions must allow it.

## Releasing a version tag (optional)

```bash
git tag -a v1.6.0 -m "v1.6.0" && git push origin v1.6.0
```

This publishes `:1.6.0` next to the branch tags, and later `git describe` versions count from it.

## Costs

The repository is public, so Actions minutes and GHCR storage for public images are free. A run takes about 10 minutes.
