# Story 28.8: Public repository, CI/CD image pipeline, Unraid template

Status: in-progress

<!-- Created 2026-12-28 from the owner-approved plan (owner: "set up proper CI/CD … use Unraid's docker upgrade mechanisms to pull the latest"; "I don't mind making the repo public"). Brings forward the GHCR part of Epic 30 / 11.5. Contract: ADR-P5 (amended), server-deployment-spec §9–10, docs/operating/ci-cd.md. -->

## Story

As the owner,
I want every passing change published as an image that Unraid can update to with one click,
so that running the server doesn't need manual builds.

## Acceptance Criteria

1. **Public repository, clean history.**
   - Removed from all history:
     - the early `data/` folder;
     - the screenshots of the real tree (`design/uploads/`);
     - real names and record ids in fixtures and notes;
     - personal email addresses and home-folder paths.
   - Authors are mapped to the GitHub noreply address.
   - The cleaned history goes to a fresh `joezilla/ancestry-manager`. The old repository stays private as `ancestry-manager-archive`.
2. **CI** (`.github/workflows/ci.yml`):
   - **Test on every pull request and push:**
     1. install;
     2. build;
     3. typecheck;
     4. lint;
     5. vitest.
   - **On `dev`, `main` and `v*` tags:**
     1. build an amd64 image;
     2. smoke-test it with `docker/smoke.sh`;
     3. push it to GHCR.
   - **Tags:**
     - `main` → `latest`, `main`;
     - `dev` → `dev`;
     - every branch build → `sha-<commit>`;
     - a `v*` tag → `x.y.z`.
   - Every pushed image gets build provenance.
3. **Unraid template** (`docker/unraid/ancestry-manager.xml`):
   - the GHCR `:latest` image;
   - the three paths, the port, user 99:100, the 120 s stop timeout and a 1 GB memory limit;
   - every optional setting as a blank advanced variable (blank = unset), with the S3 keys masked.
4. **One env file** for compose users. `docker/stack.env.example` lists every setting, and compose passes each one into the container.
5. **Docs:**
   - `ci-cd.md`;
   - `unraid.md` (template install, update badge, `:dev`, rollback to `sha-`);
   - `running-with-docker.md` (the published image);
   - the README (CI badge, server section);
   - ADR-P5 and the spec amended;
   - Story 28.8 added to `epics.md`.
6. **Acceptance with the owner:**
   - install from the template;
   - a merged change shows as *update ready* on Unraid and updates without data loss;
   - roll back to a `sha-` tag;
   - reboot.

## Tasks / Subtasks

- [x] T1. One env file (AC 4).
  - `docker-compose.yml` passes the app settings through, and `stack.env.example` holds them all.
  - `ancestry-manager.env.example` is removed.
  - An empty `LOG_LEVEL` counts as unset.
  - Tried with a throwaway container: all blank → healthy, `setup-required`.
- [x] T2. Personal data out of the current files (AC 1).
  - 10 matched name strings and 5 real record ids were replaced with invented ones in 4 and 8 files; the tests pass.
  - One personal email and the home-folder paths were removed.
- [x] T3. Lint clean, so CI can gate on it.
  - `eslint --fix`, plus small config changes and the removal of unused imports.
  - The flaky temp-folder cleanup in `server-setup.test.ts` now retries.
- [x] T4. History rewrite in a fresh bare clone with `git filter-repo` (AC 1):
  - drops `data/` and `design/uploads/`;
  - `--replace-text` and `--replace-message` (names, ids, email, home path);
  - `--mailmap` → noreply;
  - verified by scanning every blob and commit message: 0 names (3,706 patterns), 0 real ids, 0 personal emails, 0 home paths, 0 R2 values, 0 secret files;
  - the tree is identical to the cleaned `main`.
- [x] T5. CI workflow (AC 2); `smoke.sh` honours `SMOKE_IMAGE`.
- [x] T6. Unraid template (AC 3); `xmllint` passes.
- [x] T7. Docs and planning (AC 5).
- [ ] T8. Publish:
  1. rename the old repository;
  2. create the new one and push;
  3. make it public;
  4. set the GHCR package to public;
  5. move the local checkouts.
  - **Needs the owner's go.**
- [ ] T9. First CI runs green on `dev` and `main`, and the images can be pulled anonymously.
- [ ] T10. Acceptance on Unraid with the owner (AC 6).

## Dev Notes

- The scans compare against the private data repo read-only and only ever report counts.
  - The match lists live in the session scratchpad and are never committed.
  - The owner's own name and the copyright holder (`LICENSE`, READMEs, one design mock) are left as they are.
- Commit ids quoted in older story files refer to the pre-rewrite history (`ancestry-manager-archive`).
- `metadata-action` adds the OCI `source`/`revision`/`created` labels, which links the GHCR package to the repository.

## Change Log

- 2026-12-28: Story created and implemented up to publishing (T1–T7); publishing waits for the owner's go.
