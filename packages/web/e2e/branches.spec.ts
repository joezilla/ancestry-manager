/**
 * Story 29.4 (AC6) — viewing a branch beside main in a real browser: a branch
 * made on Branches and snapshots (Story 29.2; was Settings) opens at once, an edit on it shows only there, links and
 * Back keep the branch, the banner takes you back to main, and no page scrolls
 * sideways with the banner shown. Scratch archive only (serve.mjs).
 */
import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { SEED_FILE } from './global-setup';

const BRANCH = 'e2e/try-out';
const UI = { 'content-type': 'application/json', 'x-ai-model': 'human-ui', 'x-ai-version': '1', 'x-ai-prompt-template-id': 'e2e' };
const enc = encodeURIComponent(BRANCH);
const person = (): string => (JSON.parse(readFileSync(SEED_FILE, 'utf8')) as { person: string }).person;

test.describe.configure({ mode: 'serial' });

async function open(page: Page, url: string) {
  await page.goto(url);
  await page.locator('header.sh-top').waitFor();
  await page.waitForTimeout(500);
}

test.beforeAll(async ({ request }) => {
  const made = await request.post('/api/branches', { headers: UI, data: { name: BRANCH } });
  expect([200, 201, 409]).toContain(made.status());
  // an edit of an invented person, on the branch only (Story 29.5: applied at once on a branch;
  // a proposal, were one made, is approved there)
  const onBranch = { ...UI, 'x-rootline-branch': enc };
  const edit = await request.post('/api/update_person_metadata', {
    headers: onBranch,
    data: { entity_id: person(), frontmatter: { display_name: 'Brandt, Probelauf' } },
  });
  expect(edit.ok(), await edit.text()).toBe(true);
  const result = (await edit.json()) as { request_id: string; status: string };
  if (result.status === 'applied') return;
  const approved = await request.post('/api/approve_staged_write', {
    headers: onBranch,
    data: { staged_request_id: result.request_id, human_reasoning: 'e2e' },
  });
  expect(approved.ok(), await approved.text()).toBe(true);
});

test('a branch made on Branches and snapshots opens at once', async ({ page }, info) => {
  const name = `e2e/ui-${info.project.name}`;
  await open(page, '/history');
  // Story 29.2: the History column is a sheet on phones
  if (!(await page.getByTestId('history-new-branch').isVisible())) await page.getByTestId('history-title-button').click();
  await page.getByTestId('history-new-branch').click();
  await page.getByLabel('Branch name').fill(name);
  await page.getByRole('button', { name: 'New branch from main' }).click();
  await expect(page).toHaveURL(new RegExp(`/people\\?branch=${encodeURIComponent(name)}$`));
  await expect(page.getByTestId('branch-banner')).toContainText(`Viewing branch ${name}`);
});

test('an edit on the branch shows there only; Back to main; Back returns to the branch', async ({ page }) => {
  await open(page, `/people/${person()}?branch=${enc}`);
  await expect(page.getByTestId('branch-banner')).toContainText(`Viewing branch ${BRANCH}`);
  await expect(page.getByText('Probelauf').first()).toBeVisible();

  await page.getByRole('button', { name: 'Back to main' }).click();
  await expect(page).toHaveURL(new RegExp(`/people/${person()}$`));
  await expect(page.getByTestId('branch-banner')).toHaveCount(0);
  await expect(page.getByText('Probelauf')).toHaveCount(0);

  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`branch=${enc}`));
  await expect(page.getByTestId('branch-banner')).toBeVisible();
  await expect(page.getByText('Probelauf').first()).toBeVisible();
});

test('in-app links keep the branch', async ({ page }) => {
  await open(page, `/people?branch=${enc}`);
  await page.getByText('Probelauf').first().click();
  await expect(page).toHaveURL(new RegExp(`/people/${person()}.*branch=${enc}`));
});

test('no page scrolls sideways with the banner shown', async ({ page }) => {
  for (const url of [`/people/${person()}?branch=${enc}`, `/albums?branch=${enc}`, `/settings?branch=${enc}`]) {
    await open(page, url);
    await expect(page.getByTestId('branch-banner')).toBeVisible();
    const m = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth, win: window.innerWidth }));
    expect(m.doc, `${url}: the document is wider than the window`).toBeLessThanOrEqual(m.win);
  }
});

test('the switcher opens the same page on another branch', async ({ page }) => {
  await open(page, '/albums');
  const switcher = page.getByTestId('branch-switcher').first();
  if (!(await switcher.isVisible())) test.skip(true, 'switcher sits in the drawer at this width');
  await switcher.click();
  await page.getByRole('menuitemradio', { name: new RegExp(BRANCH) }).click();
  await expect(page).toHaveURL(new RegExp(`/albums\\?branch=${enc}`));
  await expect(page.getByTestId('branch-banner')).toBeVisible();
});

test('Story 29.5: a branch opened with a title and purpose shows both on History, without sideways scroll', async ({ page, request }) => {
  const made = await request.post('/api/branches', { headers: UI, data: { title: 'E2E letters import', purpose: 'Twelve invented letters, kept apart from main.' } });
  expect([200, 201]).toContain(made.status());
  const name = ((await made.json()) as { name: string }).name;
  await open(page, `/history?branch_name=${encodeURIComponent(name)}`);
  const detail = page.getByTestId('branch-detail');
  await expect(detail.locator('h1')).toHaveText('E2E letters import');
  await expect(page.getByTestId('branch-purpose')).toHaveText('Twelve invented letters, kept apart from main.');
  // Review 29.5 (UI rule 3.7): the name is behind the copy button, not bare text.
  await expect(page.getByTestId('branch-meta')).not.toContainText(name);
  await expect(detail.locator(`[data-testid="id-copy"][data-id="${name}"]`)).toHaveCount(1);
  const m = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth, win: window.innerWidth }));
  expect(m.doc, 'the document is wider than the window').toBeLessThanOrEqual(m.win);
});

test('Story 29.6: merge a branch into main from History; the merge is listed on main, without sideways scroll', async ({ page, request }, info) => {
  const name = `e2e/merge-${info.project.name}`;
  const made = await request.post('/api/branches', { headers: UI, data: { name, title: `E2E merge ${info.project.name}` } });
  expect([200, 201]).toContain(made.status());
  const person = await request.post('/api/create_person', { headers: { ...UI, 'x-rootline-branch': encodeURIComponent(name) }, data: { display_name: `Lindqvist, Probe ${info.project.name}`, direct_execute: true } });
  expect(person.ok(), await person.text()).toBe(true);

  await open(page, `/history?branch_name=${encodeURIComponent(name)}`);
  await page.getByTestId('branch-merge').click();
  const dialog = page.getByTestId('merge-dialog');
  await expect(dialog.getByTestId('merge-counts')).toContainText('1 record changed on this branch: 1 added.');
  const w = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth, win: window.innerWidth }));
  expect(w.doc, 'the merge dialog is wider than the window').toBeLessThanOrEqual(w.win);
  await dialog.getByTestId('merge-reasoning').fill('An invented record for the check');
  await dialog.getByTestId('merge-save').click();
  await expect(page).toHaveURL(/\/history\?branch_name=main$/);
  const merges = page.getByTestId('merges-section');
  await expect(merges).toContainText(`E2E merge ${info.project.name}`);
  await expect(merges).toContainText(`Lindqvist, Probe ${info.project.name} · Approved`);
  const m = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth, win: window.innerWidth }));
  expect(m.doc, 'the document is wider than the window').toBeLessThanOrEqual(m.win);
});

test('Story 29.7: a branch waiting for review is decided record by record in the queue and merged, without sideways scroll', async ({ page, request }, info) => {
  const p = info.project.name;
  const name = `e2e/review-${p}`;
  const onMain = await request.post('/api/create_person', { headers: UI, data: { display_name: `Keller, Anna ${p}`, direct_execute: true } });
  expect(onMain.ok(), await onMain.text()).toBe(true);
  const shared = ((await onMain.json()) as { person_id: string }).person_id;
  const made = await request.post('/api/branches', { headers: UI, data: { name, title: `E2E review ${p}` } });
  expect([200, 201]).toContain(made.status());
  const onBranch = { ...UI, 'x-rootline-branch': encodeURIComponent(name) };
  for (const n of [`Keller, Emil ${p}`, `Keller, Unsure ${p}`]) {
    const r = await request.post('/api/create_person', { headers: onBranch, data: { display_name: n, direct_execute: true } });
    expect(r.ok(), await r.text()).toBe(true);
  }
  // the same field changed on the branch and on main: a conflict
  const rb = await request.post('/api/update_person_metadata', { headers: onBranch, data: { entity_id: shared, frontmatter: { display_name: `Keller, Anna (letters) ${p}` }, direct_execute: true } });
  expect(rb.ok(), await rb.text()).toBe(true);
  const rm = await request.post('/api/update_person_metadata', { headers: UI, data: { entity_id: shared, frontmatter: { display_name: `Keller, Anna (main) ${p}` }, direct_execute: true } });
  expect(rm.ok(), await rm.text()).toBe(true);
  const staged = (await rm.json()) as { status: string; request_id: string };
  if (staged.status === 'staged') {
    const ok = await request.post('/api/approve_staged_write', { headers: UI, data: { staged_request_id: staged.request_id, human_reasoning: 'e2e' } });
    expect(ok.ok(), await ok.text()).toBe(true);
  }
  const asked = await request.post('/api/branches/review', { headers: UI, data: { name, summary: `Three Keller records ${p}` } });
  expect(asked.ok(), await asked.text()).toBe(true);

  await open(page, '/review-queue');
  const item = page.getByTestId(`branch-review-item-${name}`);
  await expect(item).toContainText(`E2E review ${p}`);
  await expect(item).toContainText(`Three Keller records ${p}`);
  const wq = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth, win: window.innerWidth }));
  expect(wq.doc, 'the queue is wider than the window').toBeLessThanOrEqual(wq.win);
  await item.getByRole('link').click();
  await expect(page).toHaveURL(/\/review-queue\/branch\?name=/);
  await expect(page.getByTestId('branch-review-types')).toContainText('People: 2 added, 1 changed');
  const wb = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth, win: window.innerWidth }));
  expect(wb.doc, 'the branch review is wider than the window').toBeLessThanOrEqual(wb.win);

  // the conflicted record comes first: keep the branch's name, then approve it with the key
  const first = page.locator('[data-record]').first();
  await expect(first).toContainText(`Keller, Anna (letters) ${p}`);
  await first.getByText('Take the branch’s').click();
  // review 29.7 — the focus stays on the choice and the keys still work there
  await page.keyboard.press('a');
  await page.getByTestId('record-reason-confirm').click();
  await expect(page.getByTestId('record-reason')).toHaveCount(0);
  await expect(page.getByTestId('branch-review-progress')).toHaveText('1 of 3 decided');
  // the focus moved on; reject the next one with r and a reason
  await expect(page.locator('[data-record][aria-current="true"]')).not.toContainText(`Keller, Anna`);
  await page.keyboard.press('r');
  await page.getByTestId('record-reason-text').fill('Not in the letters');
  await page.getByTestId('record-reason-confirm').click();
  await expect(page.getByTestId('branch-review-progress')).toHaveText('2 of 3 decided');
  // approve the rest and merge (Shift+A)
  await page.keyboard.press('Shift+A');
  const dialog = page.getByTestId('branch-merge-dialog');
  await expect(dialog.getByTestId('branch-merge-counts')).toContainText('2 records approved (1 not decided yet, approved now), 1 rejected.');
  // review 29.7 — what approve-all approves is named
  await expect(dialog.getByTestId('branch-merge-implicit')).toHaveCount(1);
  const wd = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth, win: window.innerWidth }));
  expect(wd.doc, 'the merge dialog is wider than the window').toBeLessThanOrEqual(wd.win);
  await dialog.getByTestId('branch-merge-dialog-text').fill('The letters name them');
  await dialog.getByTestId('branch-merge-dialog-confirm').click();
  await expect(page).toHaveURL(/\/review-queue$/);
  await expect(page.getByTestId('merged-toast')).toContainText('2 approved, 1 rejected');
  await expect(page.getByTestId(`branch-review-item-${name}`)).toHaveCount(0);

  const person = await request.get(`/api/get_entity?id=${shared}`, { headers: UI });
  expect(person.ok(), await person.text()).toBe(true);
  expect(await person.text()).toContain(`Keller, Anna (letters) ${p}`);
});

test('Story 29.7: Back from a branch review returns to the queue', async ({ page, request }, info) => {
  const name = `e2e/back-${info.project.name}`;
  const made = await request.post('/api/branches', { headers: UI, data: { name, title: `E2E back ${info.project.name}` } });
  expect([200, 201]).toContain(made.status());
  const r = await request.post('/api/create_person', { headers: { ...UI, 'x-rootline-branch': encodeURIComponent(name) }, data: { display_name: `Holm, Back ${info.project.name}`, direct_execute: true } });
  expect(r.ok(), await r.text()).toBe(true);
  expect((await request.post('/api/branches/review', { headers: UI, data: { name, summary: 'One record' } })).ok()).toBe(true);
  await open(page, '/review-queue');
  await page.getByTestId(`branch-review-item-${name}`).getByRole('link').click();
  await expect(page.getByTestId('branch-review')).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/\/review-queue$/);
  await expect(page.getByTestId(`branch-review-item-${name}`)).toBeVisible();
});

async function openHistoryPanel(page: Page) {
  // Phones: the History column is a sheet, opened from the title (all snapshots) or the button above a detail.
  if (await page.getByTestId('history-panel').isVisible()) return;
  const title = page.getByTestId('history-title-button');
  if (await title.isVisible()) await title.click();
  else await page.getByTestId('history-open-sheet').click();
  await expect(page.getByTestId('history-panel')).toBeVisible();
}

const noSideways = async (page: Page, what: string) => {
  const m = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth, win: window.innerWidth }));
  expect(m.doc, `${what} is wider than the window`).toBeLessThanOrEqual(m.win);
};

test('Story 29.8: start a hypothesis on History, compare a person side by side, abandon it with a reason; Back from the abandoned page', async ({ page, request }, info) => {
  const p = info.project.name;
  const made = await request.post('/api/create_person', { headers: UI, data: { display_name: `Keller, Hartmut ${p}`, direct_execute: true } });
  expect(made.ok(), await made.text()).toBe(true);
  const personId = ((await made.json()) as { person_id: string }).person_id;

  await open(page, '/history');
  await openHistoryPanel(page);
  await page.getByTestId('history-new-hypothesis').click();
  const dialog = page.getByTestId('new-hypothesis-dialog');
  await dialog.getByTestId('hypothesis-title').fill(`Hartmut was born in Bremen ${p}`);
  await expect(dialog).toContainText(`Name: hypo/hartmut-was-born-in-bremen-${p}`);
  await dialog.getByTestId('hypothesis-purpose').fill('The 1871 letter names Bremen.');
  await noSideways(page, 'the new hypothesis dialog');
  await dialog.getByTestId('hypothesis-save').click();
  const name = `hypo/hartmut-was-born-in-bremen-${p}`;
  await expect(page).toHaveURL(new RegExp(`branch=${encodeURIComponent(name).replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&')}`));
  const detail = page.getByTestId('branch-detail');
  await expect(detail.locator('h1')).toHaveText(`Hartmut was born in Bremen ${p}`);
  await expect(page.getByTestId('branch-banner')).toContainText(`Viewing the hypothesis Hartmut was born in Bremen ${p}`);
  await noSideways(page, 'the hypothesis page');

  // a change on the hypothesis only
  const edit = await request.post('/api/update_person_metadata', { headers: { ...UI, 'x-rootline-branch': encodeURIComponent(name) }, data: { entity_id: personId, frontmatter: { display_name: `Keller, Hartmut of Bremen ${p}` } } });
  expect(edit.ok(), await edit.text()).toBe(true);

  // compare the person: main beside the hypothesis
  const picker = page.getByTestId('hypothesis-compare').getByRole('combobox');
  await picker.click();
  await picker.fill(`Keller, Hartmut of Bremen ${p}`);
  await page.getByRole('option', { name: new RegExp(`Hartmut of Bremen ${p}`) }).first().click();
  const compare = page.getByTestId('snapshot-compare');
  await expect(compare).toContainText(`Keller, Hartmut of Bremen ${p}`);
  await expect(compare).toContainText(`Keller, Hartmut ${p}`);
  await expect(compare).toContainText('Hypothesis');
  await noSideways(page, 'the compare dialog');
  await page.keyboard.press('Escape');
  await expect(compare).toHaveCount(0);

  // abandon with a reason
  await page.getByTestId('hypothesis-abandon').click();
  await page.getByTestId('branch-discard-reason').fill('The Bremen Hartmut died in 1850.');
  await page.getByRole('button', { name: 'Abandon hypothesis' }).click();
  await expect(page).toHaveURL(/\/history\?abandoned=/);
  const gone = page.getByTestId('abandoned-detail');
  await expect(gone.locator('h1')).toHaveText(`Hartmut was born in Bremen ${p}`);
  await expect(page.getByTestId('abandoned-reasoning')).toHaveText('The Bremen Hartmut died in 1850.');
  // Review 29.8 — what it changed is listed; a record compares main now with its last state
  const changed = gone.getByTestId('history-changes');
  await expect(changed).toContainText(`Keller, Hartmut of Bremen ${p}`);
  await noSideways(page, 'the abandoned page');
  await changed.getByRole('button').first().click();
  const lastState = page.getByTestId('snapshot-compare');
  await expect(lastState).toContainText('Main now');
  await expect(lastState).toContainText(`Keller, Hartmut of Bremen ${p}`);
  await noSideways(page, 'the abandoned compare dialog');
  await page.keyboard.press('Escape');
  await expect(lastState).toHaveCount(0);
  // main never changed
  const onMain = (await (await request.get('/api/query?type=person')).json()) as { rows: Array<{ id: string; display_name: string }> };
  expect(onMain.rows.find((r) => r.id === personId)?.display_name).toBe(`Keller, Hartmut ${p}`);

  // Back from an abandoned page opened from the list returns to the list
  await open(page, '/history');
  await openHistoryPanel(page);
  await page.locator('[data-testid^="history-abandoned-discarded/hypo/hartmut-was-born-in-bremen-' + p + '/"]').first().click();
  await expect(page.getByTestId('abandoned-detail')).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/\/history$/);
});

test('Story 29.8: promote a hypothesis into main from History', async ({ page, request }, info) => {
  const p = info.project.name;
  const made = await request.post('/api/branches', { headers: UI, data: { title: `Greta had a sister ${p}`, kind: 'hypo' } });
  expect(made.status(), await made.text()).toBe(201);
  const name = ((await made.json()) as { name: string }).name;
  expect(name).toBe(`hypo/greta-had-a-sister-${p}`);
  const r = await request.post('/api/create_person', { headers: { ...UI, 'x-rootline-branch': encodeURIComponent(name) }, data: { display_name: `Keller, Ilse ${p}`, direct_execute: true } });
  expect(r.ok(), await r.text()).toBe(true);

  await open(page, `/history?branch_name=${encodeURIComponent(name)}`);
  await page.getByTestId('branch-merge').click();
  const dialog = page.getByTestId('merge-dialog');
  await expect(dialog).toContainText(`Promote “Greta had a sister ${p}” into main`);
  await expect(dialog.getByTestId('merge-counts')).toContainText('1 record changed on this hypothesis: 1 added.');
  await dialog.getByTestId('merge-reasoning').fill('The baptism entry names Ilse.');
  await noSideways(page, 'the promote dialog');
  await dialog.getByTestId('merge-save').click();
  await expect(page).toHaveURL(/\/history\?branch_name=main$/);
  await expect(page.getByTestId('merges-section')).toContainText(`Keller, Ilse ${p} · Approved`);
});

test('Story 35.9: Update from main settles a conflict in the dialog; a main that moved meanwhile is asked again; the viewed branch refreshes', async ({ page, request }, info) => {
  const p = info.project.name;
  const name = `e2e/update-${p}`;
  const rename = async (headers: Record<string, string>, id: string, display: string) => {
    const r = await request.post('/api/update_person_metadata', { headers, data: { entity_id: id, frontmatter: { display_name: display }, direct_execute: true } });
    expect(r.ok(), await r.text()).toBe(true);
    const res = (await r.json()) as { status: string; request_id: string };
    if (res.status === 'staged') {
      const ok = await request.post('/api/approve_staged_write', { headers, data: { staged_request_id: res.request_id, human_reasoning: 'e2e' } });
      expect(ok.ok(), await ok.text()).toBe(true);
    }
  };
  const made0 = await request.post('/api/create_person', { headers: UI, data: { display_name: `Holm, Ida ${p}`, direct_execute: true } });
  expect(made0.ok(), await made0.text()).toBe(true);
  const shared = ((await made0.json()) as { person_id: string }).person_id;
  const made = await request.post('/api/branches', { headers: UI, data: { name, title: `E2E update ${p}` } });
  expect([200, 201]).toContain(made.status());
  const onBranch = { ...UI, 'x-rootline-branch': encodeURIComponent(name) };
  await rename(onBranch, shared, `Holm, Ida (letters) ${p}`);
  await rename(UI, shared, `Holm, Ida (main) ${p}`);

  await open(page, `/history?branch_name=${encodeURIComponent(name)}&branch=${encodeURIComponent(name)}`);
  await page.getByTestId('branch-update-inline').click();
  const dialog = page.getByTestId('update-dialog');
  await expect(dialog.getByTestId('update-conflicts')).toContainText(`Holm, Ida (main) ${p}`);
  await expect(dialog.getByTestId('update-save')).toBeDisabled();
  // ui-rules §4.4 — full screen below sm; never wider than the window
  const box = await page.getByRole('dialog').boundingBox();
  const vw = page.viewportSize()!.width;
  if (vw < 600) expect(Math.round(box!.width)).toBe(vw);
  const wd = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth, win: window.innerWidth }));
  expect(wd.doc, 'the update dialog is wider than the window').toBeLessThanOrEqual(wd.win);
  await dialog.getByText('Take main’s', { exact: true }).click();
  await expect(dialog.getByTestId('update-save')).toBeEnabled();

  // main changes the same field again while the dialog is open: the update is refused, the plan reloads,
  // and the choice made on the old value is asked again
  await rename(UI, shared, `Holm, Ida (main, later) ${p}`);
  await dialog.getByTestId('update-save').click();
  await expect(dialog.getByTestId('update-error')).toContainText('changed since you opened this');
  await expect(dialog.getByTestId('update-conflicts')).toContainText(`Holm, Ida (main, later) ${p}`);
  await expect(dialog.getByTestId('update-open')).toHaveText('1 field still to choose');
  await dialog.getByText('Keep the branch’s', { exact: true }).click();
  await dialog.getByTestId('update-save').click();
  await expect(dialog).toHaveCount(0);
  // the page of the branch being viewed shows its new state without a reload: main is no longer ahead
  await expect(page.getByTestId('branch-update-inline')).toHaveCount(0);

  const onDev = await request.get(`/api/get_entity?id=${shared}`, { headers: onBranch });
  expect(onDev.ok(), await onDev.text()).toBe(true);
  expect(await onDev.text()).toContain(`Holm, Ida (letters) ${p}`);
});

test('Review 35.13: History panel copy buttons are 40 px on touch widths; a reason dialog keeps its actions on screen when its content scrolls', async ({ page, request }, info) => {
  const p = info.project.name;
  const made = await request.post('/api/branches', { headers: UI, data: { title: `E2E copy target ${p}` } });
  expect([200, 201]).toContain(made.status());
  const name = ((await made.json()) as { name: string }).name;
  await open(page, `/history?branch_name=${encodeURIComponent(name)}`);
  const vw = page.viewportSize()!.width;
  if (vw < 600) await page.getByTestId('history-open-sheet').click();
  const copy = page.locator(`[data-testid="history-panel"] [data-testid="id-copy"][data-id="${name}"]`).first();
  await expect(copy).toBeVisible();
  const box = (await copy.boundingBox())!;
  // ui-rules §4.5 — 40 × 40 below md (900 px), the usual 32 above.
  expect(Math.round(box.width)).toBe(vw < 900 ? 40 : 32);
  expect(Math.round(box.height)).toBe(vw < 900 ? 40 : 32);
  if (vw < 600) await page.keyboard.press('Escape');

  await page.getByRole('button', { name: 'More branch actions' }).click();
  await page.getByTestId('branch-discard').click();
  const field = page.getByTestId('branch-discard-reason');
  await field.fill(Array.from({ length: 45 }, (_, i) => `Line ${i + 1}`).join('\n'));
  const confirm = page.getByTestId('confirm-delete');
  await expect(confirm).toBeEnabled();
  const vh = page.viewportSize()!.height;
  const cb = (await confirm.boundingBox())!;
  expect(cb.y, 'the confirm button is above the bottom of the window').toBeLessThanOrEqual(vh - cb.height);
  expect(cb.y).toBeGreaterThanOrEqual(0);
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
});
