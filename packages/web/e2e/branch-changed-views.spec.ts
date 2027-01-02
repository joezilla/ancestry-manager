/**
 * "Changed on this branch" views and deleted records: a branch that deleted a
 * person, a source and a photo. Each deleted record is reached in two taps
 * (library: the Changed view, then the row or tile; tree: the strip's count,
 * which opens History on the deleted ones, then History's row), its URL on the branch says it was deleted (named from
 * where the branch left main) and opens it on main, a record main added after
 * the branch left says so, and on main there is no Changed view. Scratch
 * archive, invented names only.
 *
 * The app has no delete for people or sources, so the branch is made with git
 * in the scratch repo (as a branch made elsewhere would be); the photo is
 * deleted on it through the app.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { SEED_FILE } from './global-setup';
import { AI, UI, expectNoSidewaysScroll, open, runTag, settled } from './helpers';

/** The scratch data repo of this run's server (written by serve.mjs per port); read in beforeAll, so listing the tests needs no server. */
const repoPath = (): string => readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), `.repo-path-${process.env.E2E_PORT ?? '3997'}`), 'utf8').trim();
const seed = (): { photo: string } => JSON.parse(readFileSync(SEED_FILE, 'utf8')) as { photo: string };

let REPO = '';

let BRANCH = '';
let enc = '';
let PERSON = '';
let PERSON_NAME = '';
let SOURCE = '';
let SOURCE_TITLE = '';
let LATER = '';

test.describe.configure({ mode: 'serial' });

/**
 * Variables that point git at another repository, index or object store (as
 * core's `REPO_REDIRECTING_GIT_ENV`): a hook or shell may leave them set, and
 * the plumbing below must only ever touch the scratch repo.
 */
const REDIRECTING = ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_OBJECT_DIRECTORY', 'GIT_ALTERNATE_OBJECT_DIRECTORIES', 'GIT_COMMON_DIR', 'GIT_NAMESPACE', 'GIT_PREFIX', 'GIT_CEILING_DIRECTORIES'];

/** git in the scratch repo, with no global or system config (no signing, templates or hooks of the developer's). */
const git = (args: string[], env: Record<string, string> = {}) => {
  const base: NodeJS.ProcessEnv = { ...process.env };
  for (const k of REDIRECTING) delete base[k];
  return execFileSync('git', ['-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], {
    cwd: REPO,
    encoding: 'utf8',
    env: {
      ...base,
      GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_TERMINAL_PROMPT: '0',
      GIT_AUTHOR_NAME: 'e2e',
      GIT_AUTHOR_EMAIL: 'e2e@example.invalid',
      GIT_COMMITTER_NAME: 'e2e',
      GIT_COMMITTER_EMAIL: 'e2e@example.invalid',
      ...env,
    },
  }).trim();
};

/** A branch off main's tip with these files removed, made with git plumbing (main's checkout is not touched). */
function branchWithout(name: string, files: string[]) {
  const base = git(['rev-parse', 'refs/heads/main']);
  const dir = mkdtempSync(path.join(tmpdir(), 'otlet-e2e-index-'));
  try {
    const env = { GIT_INDEX_FILE: path.join(dir, 'index') };
    git(['read-tree', base], env);
    git(['rm', '--cached', '-q', '--', ...files], env);
    const tree = git(['write-tree'], env);
    const commit = git(['commit-tree', tree, '-p', base, '-m', 'e2e: delete a person and a source'], env);
    git(['update-ref', `refs/heads/${name}`, commit]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test.beforeAll(async ({ request }, info) => {
  REPO = repoPath();
  const tag = runTag(info);
  PERSON_NAME = `Verena Dellbrück ${tag.replace(/-/g, '')}`;
  SOURCE_TITLE = `Taufe, zweite Abschrift ${tag}`;
  const person = await request.post('/api/create_person', { headers: UI, data: { display_name: `Dellbrück, Verena ${tag.replace(/-/g, '')}`, direct_execute: true } });
  expect(person.ok(), await person.text()).toBe(true);
  PERSON = ((await person.json()) as { person_id: string }).person_id;
  const staged = await request.post('/api/create_source', { headers: AI, data: { title: SOURCE_TITLE, source_type: 'church_record' } });
  expect(staged.ok(), await staged.text()).toBe(true);
  const approved = await request.post('/api/approve_staged_write', { headers: UI, data: { staged_request_id: ((await staged.json()) as { request_id: string }).request_id, human_reasoning: 'e2e' } });
  expect(approved.ok(), await approved.text()).toBe(true);
  const rows = ((await (await request.get('/api/query?type=source&limit=500')).json()) as { rows: Array<{ id: string; display_name?: string; title?: string }> }).rows;
  SOURCE = rows.find((r) => r.display_name === SOURCE_TITLE || r.title === SOURCE_TITLE)!.id;
  expect(SOURCE).toMatch(/^S-/);

  BRANCH = `e2e/deletes-${tag}`;
  enc = encodeURIComponent(BRANCH);
  branchWithout(BRANCH, [`people/${PERSON}.md`, `sources/${SOURCE}.md`]);
  // The photo goes through the app, on the branch.
  const { 'content-type': _json, ...noBody } = UI;
  const gone = await request.delete(`/api/photos/${seed().photo}`, { headers: { ...noBody, 'x-otlet-branch': enc } });
  expect(gone.ok(), await gone.text()).toBe(true);
  // Main moves on: a person the branch never had.
  const later = await request.post('/api/create_person', { headers: UI, data: { display_name: `Brandt, Ottilie ${tag.replace(/-/g, '')}`, direct_execute: true } });
  expect(later.ok(), await later.text()).toBe(true);
  LATER = ((await later.json()) as { person_id: string }).person_id;
});

const phone = (page: Page) => (page.viewportSize()?.width ?? 1280) < 600;

/** The library column's Changed row: in the side panel, or in the sheet the title opens on phones. */
async function openChangedRow(page: Page, titleButton: string) {
  if (phone(page)) await page.getByTestId(titleButton).click();
  await page.getByTestId('library-changed').click();
  await settled(page);
}

test('Sources: the Changed view lists the deleted source; a tap compares it with main; Back returns', { tag: '@narrow' }, async ({ page }) => {
  await open(page, `/collections?view=sources&branch=${enc}`);
  await openChangedRow(page, 'sources-title-button');
  await expect(page).toHaveURL(/view=changed/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/Changed on this branch/);
  const row = page.getByTestId(`deleted-row-${SOURCE}`);
  await expect(row).toContainText(SOURCE_TITLE);
  await expect(row).toContainText('Still on main until the branch is merged');
  await expect(page.getByTestId('deleted-group').getByRole('heading', { level: 2 })).toHaveText('Deleted on this branch');
  await expectNoSidewaysScroll(page, 'sources changed view');
  await row.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText(SOURCE_TITLE);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await page.goBack();
  await expect(page).toHaveURL(/view=sources/);
});

test('Albums: the deleted photo is a faded tile with the Deleted badge; a tap compares it with main', { tag: '@narrow' }, async ({ page }) => {
  const { photo } = seed();
  await open(page, `/albums?branch=${enc}`);
  await openChangedRow(page, 'albums-title-button');
  await expect(page).toHaveURL(/view=changed/);
  const tile = page.getByTestId(`deleted-tile-${photo}`);
  await expect(tile).toBeVisible();
  await expect(tile.getByRole('img', { name: 'Deleted on this branch' })).toBeVisible();
  await expectNoSidewaysScroll(page, 'albums changed view');
  await tile.click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.goBack();
  await expect(page).not.toHaveURL(/view=changed/);
});

test('tree: the strip’s count (History on the deleted ones), then History’s row for the deleted person', async ({ page }) => {
  await open(page, `/tree?branch=${enc}`);
  await page.getByTestId('branch-change-counts').click();
  await settled(page);
  await expect(page).toHaveURL(/\/history\?branch_name=.*kind=deleted/);
  const row = page.getByTestId(`history-change-${PERSON}`);
  await expect(page.getByTestId(`history-mark-${PERSON}`)).toHaveAttribute('data-kind', 'deleted');
  await row.click();
  await expect(page.getByRole('dialog')).toContainText(PERSON_NAME.split(' ')[0]!);
  await page.keyboard.press('Escape');
  await page.goBack();
  await expect(page).toHaveURL(/\/tree/);
});

test('the URL of a deleted person says so, with Compare and Open it on main (push)', { tag: '@narrow' }, async ({ page }) => {
  await open(page, `/people/${PERSON}?branch=${enc}`);
  await expect(page.getByTestId('deleted-record-text')).toContainText('was deleted on this branch. It stays on main until the branch is merged.');
  await expect(page.getByTestId('deleted-record-text')).toContainText('Dellbrück');
  await expect(page.getByTestId('missing-change-mark')).toHaveAttribute('data-kind', 'deleted');
  await expect(page.getByTestId('other-deleted')).toContainText(SOURCE_TITLE);
  await expectNoSidewaysScroll(page, 'deleted person page');
  if (phone(page)) {
    // A full-width stack on phones.
    const w = await page.getByTestId('deleted-record-compare').evaluate((el) => el.getBoundingClientRect().width);
    const open2 = await page.getByTestId('deleted-record-open-main').evaluate((el) => el.getBoundingClientRect().width);
    expect(Math.abs(w - open2)).toBeLessThan(2);
  }
  await page.getByTestId('deleted-record-compare').click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByTestId('deleted-record-open-main').click();
  await settled(page);
  await expect(page).not.toHaveURL(/branch=/);
  await expect(page.getByTestId('deleted-record')).toHaveCount(0);
  await page.goBack();
  await expect(page.getByTestId('deleted-record')).toBeVisible();
});

test('a deleted source’s URL; a person main added later; an unknown id', async ({ page }) => {
  await open(page, `/sources/${SOURCE}?branch=${enc}`);
  await expect(page.getByTestId('deleted-record-text')).toContainText(`${SOURCE_TITLE} was deleted on this branch.`);

  await open(page, `/people/${LATER}?branch=${enc}`);
  await expect(page.getByTestId('added-on-main-text')).toHaveText('Added on main after this branch started.');
  await expect(page.getByTestId('deleted-record')).toHaveCount(0);

  await open(page, `/people/P-01JE2E0000000000000000ZZZZ?branch=${enc}`);
  await expect(page.getByText('Person not found')).toBeVisible();
});

test('on main: no Changed row, and view=changed leaves the URL', { tag: '@narrow' }, async ({ page }) => {
  await open(page, '/collections?view=changed');
  await expect(page).not.toHaveURL(/view=changed/);
  if (phone(page)) await page.getByTestId('sources-title-button').click();
  await expect(page.getByTestId('library-changed')).toHaveCount(0);
});
