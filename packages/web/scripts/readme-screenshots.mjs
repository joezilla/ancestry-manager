/**
 * The README screenshots (.github/readme/app.png, review.png, tree.png,
 * phones.png) and the banner (banner.png, drawn from banner.html), made from a
 * small invented archive: the app never sees real family data here.
 *
 *   pnpm build
 *   cd packages/web && node scripts/readme-screenshots.mjs [--keep <folder>]
 *
 * It creates a scratch data repo in a temp folder (or in --keep, a new or
 * empty folder, never cleared, left in place for a look afterwards), starts
 * the built server on it (port README_PORT, default 3996, local mode, with
 * its own config, state and blob folders),
 * fills it through the app's own API (the Reppot family over three
 * generations, letters in a collection with sub-collections, an album with
 * generated placeholder pictures, and four proposals from an AI peer), then
 * takes the pictures with Playwright in light mode. Check each image before
 * committing it.
 */
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '../../..');
const out = path.join(repoRoot, '.github/readme');
const PORT = Number(process.env.README_PORT ?? 3996);
const BASE = `http://localhost:${PORT}`;

const keepAt = process.argv.indexOf('--keep');
if (keepAt > 0 && !process.argv[keepAt + 1]) {
  console.error('--keep needs a folder: a new or empty one (it is never cleared)');
  process.exit(2);
}
const root = keepAt > 0 ? path.resolve(process.argv[keepAt + 1]) : mkdtempSync(path.join(tmpdir(), 'otlet-readme-'));
// Never delete a folder this script did not create: --keep takes a new or empty folder only.
if (keepAt > 0 && existsSync(root) && readdirSync(root).length > 0) {
  console.error(`--keep ${root}: the folder is not empty; give a new or empty folder`);
  process.exit(2);
}
const dir = (name) => {
  const p = path.join(root, name);
  mkdirSync(p, { recursive: true });
  return p;
};
const data = dir('data');
const home = dir('home');
const KEEP = ['PATH', 'TMPDIR', 'LANG', 'TZ'];
const env = Object.fromEntries(KEEP.filter((k) => process.env[k] !== undefined).map((k) => [k, process.env[k]]));
Object.assign(env, {
  HOME: home,
  GIT_CONFIG_NOSYSTEM: '1',
  PORT: String(PORT),
  OTLET_DATA_REPO_ROOT: data,
  OTLET_CONFIG_DIR: dir('config'),
  OTLET_STATE_DIR: dir('state'),
  OTLET_BLOB_DRIVER: 'local',
  OTLET_BLOB_DIR: dir('blobs'),
  OTLET_GIT_NAME: 'readme',
  OTLET_GIT_EMAIL: 'readme@example.invalid',
});
const git = (...args) => execFileSync('git', args, { cwd: data, stdio: 'ignore', env });
git('init', '-q', '-b', 'main');
git('commit', '-q', '--allow-empty', '-m', 'init');

const server = spawn('npx', ['tsx', 'src/index.ts'], { cwd: path.resolve(here, '../../server'), env, stdio: ['ignore', 'ignore', 'inherit'] });
const stop = () => server.kill('SIGTERM');
process.on('exit', stop);

const UI = { 'content-type': 'application/json', 'x-ai-model': 'human-ui', 'x-ai-version': '1', 'x-ai-prompt-template-id': 'readme' };
const AI = { ...UI, 'x-ai-model': 'claude-opus-5/research' };
async function call(url, headers, body) {
  const r = await fetch(BASE + url, { method: 'POST', headers, body: JSON.stringify(body) });
  if (!r.ok) throw new Error(`${url}: ${r.status} ${await r.text()}`);
  return r.json();
}
async function get(url) {
  const r = await fetch(BASE + url);
  if (!r.ok) throw new Error(`${url}: ${r.status} ${await r.text()}`);
  return r.json();
}
/** Staged by the AI peer, approved by the researcher; answers the approval. */
async function approved(url, body) {
  const staged = await call(url, AI, body);
  return call('/api/approve_staged_write', UI, { staged_request_id: staged.request_id, human_reasoning: 'readme seed' });
}
async function idOf(type, name) {
  const rows = (await get(`/api/query?type=${type}`)).rows;
  const row = rows.find((r) => (r.display_name ?? r.title) === name);
  if (!row) throw new Error(`no ${type} named ${name}`);
  return row.id;
}

async function seed() {
  const people = {
    august: ['Reppot, August Wilhelm', 'male', '1841', '1909'],
    marie: ['Reppot, Marie', 'female', '1846', 'abt 1915'],
    karl: ['Reppot, Karl Friedrich', 'male', '13 Aug 1872', '7 Feb 1944'],
    elise: ['Reppot, Elise', 'female', '1876', '1958'],
    heinrich: ['Reppot, Heinrich', 'male', '1901', null],
    grete: ['Reppot, Margarete "Grete"', 'female', '1904', null],
    otto: ['Reppot, Otto', 'male', '1908', null],
  };
  const id = {};
  for (const [key, [name, sex, born, died]] of Object.entries(people)) {
    await approved('/api/create_person', { display_name: name, sex });
    id[key] = await idOf('person', name);
    await approved('/api/create_conclusion', { target_entity: id[key], fact: 'birth', value: { date: born }, surety: 'high', preferred: true, reasoning: 'Family bible entry.' });
    if (died) await approved('/api/create_conclusion', { target_entity: id[key], fact: 'death', value: { date: died }, surety: 'high', preferred: true, reasoning: 'Family bible entry.' });
  }
  const rel = (a, kind, b) => approved('/api/update_person_relations', { entity_id: id[a], action: 'add', kind, other_id: id[b], auto_mirror: true, surety: 'high', reasoning: 'Family bible entry.' });
  await rel('august', 'spouse', 'marie');
  await rel('karl', 'parent', 'august');
  await rel('karl', 'parent', 'marie');
  await rel('karl', 'spouse', 'elise');
  for (const child of ['heinrich', 'grete', 'otto']) {
    await rel(child, 'parent', 'karl');
    await rel(child, 'parent', 'elise');
  }

  // Letters between Karl and Elise, in a family collection with sub-collections.
  const letters = [
    ['Köln', [['Letter from Karl to Elise', '1898-03-12'], ['Letter from Elise to Karl', '1899-06-02'], ['Postcard from Karl, Deutz', '1905-08-21'], ['Letter from Karl to Elise', '1913-01-09']]],
    ['Feldpost', [['Field postcard from Karl', '1914-10-03'], ['Letter from Karl, Flanders', '1915-04-17'], ['Field postcard from Karl', '1916-12-24'], ['Letter from Elise to Karl', '1917-05-30'], ['Letter from Karl to Elise', '1918-11-20']]],
    ['Hamburg', [['Letter from Elise to Grete', '1919-09-14'], ['Letter from Karl to Otto', '1926-02-08'], ['Letter from Elise to Heinrich', '1932-07-01']]],
  ];
  const top = (await call('/api/create_collection', UI, { title: 'Reppot family letters', description: 'Letters and postcards kept by Elise Reppot.', direct_execute: true })).collection_id;
  let first;
  for (const [place, items] of letters) {
    const sources = [];
    for (const [title, date] of items) {
      const full = `${title}, ${date.slice(0, 4)}`;
      await approved('/api/create_source', { title: full, source_type: title.startsWith('Postcard') || title.startsWith('Field') ? 'postcard' : 'letter' });
      const s = await idOf('source', full);
      first ??= s;
      sources.push(s);
      await approved('/api/update_source_metadata', { source_id: s, frontmatter: { document_date: { precision: 'exact', value: date, surety: 'high' } } });
      const writer = title.includes('from Elise') ? 'elise' : 'karl';
      await approved('/api/update_source_people', { source_id: s, add: [{ person_id: id[writer], role: 'writer' }, { person_id: id[writer === 'karl' ? 'elise' : 'karl'], role: 'recipient' }] });
    }
    await call('/api/create_collection', UI, { title: place, parent_id: top, sources, direct_execute: true });
  }
  await approved('/api/create_source', { title: 'Parish register of St. Severin, Köln', source_type: 'church_record' });
  const register = await idOf('source', 'Parish register of St. Severin, Köln');
  await call('/api/create_collection', UI, { title: 'Parish records', description: 'Baptisms and marriages copied from the parish books.', sources: [register], direct_execute: true });
  await approved('/api/create_evidence', { target_source_id: register, statement: 'Karl Friedrich Reppot, son of August Wilhelm Reppot and Marie, baptised 20 Aug 1872.', subject_refs: [id.karl, id.august, id.marie], surety: 'high', reasoning_note: 'Read from the register copy.' });

  // An album with generated placeholder pictures (no real photographs).
  const album = (await call('/api/create_album', UI, { title: 'Wedding 1898', date_range: '1898', direct_execute: true })).album_id;
  for (const [i, tint] of ['#b89a72', '#9c8a6e', '#a88f68', '#8f7c60'].entries()) {
    const png = await placeholderPicture(tint, i);
    const form = new FormData();
    form.append('file', new Blob([png], { type: 'image/png' }), `wedding-${i + 1}.png`);
    const up = await (await fetch(BASE + '/api/upload_attachment', { method: 'POST', body: form })).json();
    await call('/api/create_attachment', UI, { attachment_id: up.attachment_id, kind: up.kind, mime: up.mime, ...(up.storage === 'blob' ? { storage: 'blob' } : { local_path: up.local_path }), sha256: up.sha256, size_bytes: up.size_bytes, direct_execute: true });
    await call('/api/create_photo', UI, { front_attachment_id: up.attachment_id, album_ids: [album], date: '12 May 1898', place_text: 'Köln', people: [{ person_id: id.karl }, { person_id: id.elise }], direct_execute: true });
  }

  // Four proposals from the AI peer, left for review.
  await call('/api/update_source_people', AI, { source_id: first, add: [{ person_id: id.august, role: 'mentioned' }] });
  await call('/api/create_conclusion', AI, { target_entity: id.otto, fact: 'occupation', value: { text: 'Shipping clerk' }, surety: 'low', reasoning: 'Named as a clerk in the 1926 letter.' });
  await call('/api/create_conclusion', AI, { target_entity: id.heinrich, fact: 'residence', value: { place: 'Hamburg' }, surety: 'medium', reasoning: 'The 1932 letter is addressed to him in Hamburg.' });
  await call('/api/create_conclusion', AI, { target_entity: id.elise, fact: 'birth', value: { date: '3 Apr 1876', place: 'Köln' }, surety: 'high', reasoning: 'Her age and birthplace in the marriage entry.' });
  return { karl: id.karl };
}

let browser;
async function placeholderPicture(tint, i) {
  const page = await browser.newPage({ viewport: { width: 480, height: i % 2 ? 600 : 360 } });
  await page.setContent(`<body style="margin:0;background:${tint};filter:sepia(.5)"><svg width="100%" height="100%" viewBox="0 0 100 100" preserveAspectRatio="none"><defs><radialGradient id="v"><stop offset="55%" stop-color="#fff" stop-opacity=".25"/><stop offset="100%" stop-color="#000" stop-opacity=".45"/></radialGradient></defs><rect width="100" height="100" fill="url(#v)"/><circle cx="${38 + i * 4}" cy="42" r="9" fill="#5b4a36" opacity=".55"/><rect x="${28 + i * 4}" y="52" width="20" height="40" rx="6" fill="#5b4a36" opacity=".55"/><circle cx="${62 - i * 3}" cy="44" r="8" fill="#5b4a36" opacity=".5"/><rect x="${53 - i * 3}" y="53" width="18" height="40" rx="6" fill="#5b4a36" opacity=".5"/></svg></body>`);
  const png = await page.screenshot();
  await page.close();
  return png;
}

async function shoot(page, url, file, ready) {
  await page.goto(BASE + url);
  await page.locator('header.sh-top').waitFor();
  await page.getByText(ready).first().waitFor();
  await page.waitForLoadState('networkidle');
  await sleep(600);
  return page.screenshot({ path: file ? path.join(out, file) : undefined });
}

async function main() {
  for (let i = 0; i < 120; i++) {
    if (await fetch(`${BASE}/api/health`).then((r) => r.ok, () => false)) break;
    await sleep(500);
  }
  browser = await chromium.launch();
  console.error('readme: seeding the invented archive');
  const ids = await seed();
  console.error('readme: taking the pictures');
  const light = { colorScheme: 'light', deviceScaleFactor: 1 };

  const desk = await browser.newPage({ ...light, viewport: { width: 1440, height: 900 } });
  await shoot(desk, '/collections', 'app.png', 'Reppot family letters');
  await desk.setViewportSize({ width: 1440, height: 480 });
  await shoot(desk, '/review-queue', 'review.png', 'New fact');
  await desk.setViewportSize({ width: 1280, height: 720 });
  await shoot(desk, `/tree/${encodeURIComponent(ids.karl)}`, 'tree.png', 'Margarete');

  const phone = await browser.newPage({ ...light, viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const a = (await shoot(phone, '/collections', null, 'Reppot family letters')).toString('base64');
  const b = (await shoot(phone, `/people/${encodeURIComponent(ids.karl)}`, null, 'At a glance')).toString('base64');
  const frame = await browser.newPage({ viewport: { width: 1440, height: 960 } });
  const device = (img) => `<div class="d"><img src="data:image/png;base64,${img}"></div>`;
  await frame.setContent(`<body style="margin:0;height:960px;display:flex;gap:120px;align-items:center;justify-content:center;background:radial-gradient(900px 500px at 50% 0%,#e3efe8,transparent 70%),#f3f1ec"><style>.d{width:390px;height:844px;padding:14px;border-radius:56px;background:#1d211f;box-shadow:0 30px 60px rgba(0,0,0,.18)}.d img{width:390px;height:844px;border-radius:44px;display:block}</style>${device(a)}${device(b)}</body>`);
  await frame.screenshot({ path: path.join(out, 'phones.png') });

  const banner = await browser.newPage({ viewport: { width: 1600, height: 500 } });
  await banner.goto('file://' + path.join(out, 'banner.html'), { waitUntil: 'networkidle' });
  // Runs in the page: wait for the web fonts before the picture.
  await banner.evaluate('document.fonts.ready');
  await banner.screenshot({ path: path.join(out, 'banner.png') });

  await browser.close();
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await browser?.close().catch(() => undefined);
    stop();
    await sleep(1500);
    if (keepAt < 0) rmSync(root, { recursive: true, force: true });
  });
