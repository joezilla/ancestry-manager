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
