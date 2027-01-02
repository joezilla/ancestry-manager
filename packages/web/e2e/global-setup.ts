/**
 * Rootline 2.0, Story 32.6 — fill the scratch archive with invented records
 * (people, a source with a long title, a collection, an album, two proposals)
 * and write their IDs for the checks to visit.
 *
 * Story 35.15 — also an artifact, a photo in the album, a smart group and a
 * saved tree view, and the place serve.mjs wrote, so those pages are visited.
 */
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FullConfig } from '@playwright/test';

export const SEED_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), '.seed.json');

import { AI, UI } from './helpers';

/** Every ID the checks visit. */
export interface Seed {
  person: string;
  source: string;
  collection: string;
  album: string;
  proposal: string;
  place: string;
  artifact: string;
  photo: string;
  smartGroup: string;
  savedView: string;
}

/** A 1 × 1 PNG. */
const TINY_PNG =
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da636400010000000500010d0a2db40000000049454e44ae426082';

export default async function globalSetup(config: FullConfig): Promise<void> {
  const base = config.projects[0]!.use.baseURL!;
  const post = async (url: string, headers: Record<string, string>, body: unknown) => {
    const r = await fetch(base + url, { method: 'POST', headers, body: JSON.stringify(body) });
    if (!r.ok) throw new Error(`${url}: ${r.status} ${await r.text()}`);
    return (await r.json()) as Record<string, unknown>;
  };
  const get = async (url: string) =>
    (await (await fetch(base + url)).json()) as Record<string, unknown>;
  const approved = async (url: string, body: unknown) => {
    const staged = await post(url, AI, body);
    await post('/api/approve_staged_write', UI, {
      staged_request_id: staged.request_id,
      human_reasoning: 'e2e seed',
    });
  };

  for (const name of ['Brandt, Karl', 'Brandt, Elise', 'Brandt, Heinrich Wilhelm Friedrich'])
    await approved('/api/create_person', { display_name: name });
  await approved('/api/create_source', {
    title: 'Letter from Karl to Elise, Köln, 12 March 1912, with a long title that wraps on phones',
    source_type: 'letter',
  });
  const person = ((await get('/api/query?type=person')).rows as Array<{ id: string }>)[0]!.id;
  const source = ((await get('/api/query?type=source')).rows as Array<{ id: string }>)[0]!.id;
  const collection = (
    await post('/api/create_collection', UI, {
      title: 'Letters, 1898 to 1943',
      sources: [source],
      direct_execute: true,
    })
  ).collection_id as string;
  const album = (
    await post('/api/create_album', UI, { title: 'Wedding 1898', direct_execute: true })
  ).album_id as string;
  const proposal = (
    await post('/api/update_source_metadata', AI, {
      source_id: source,
      frontmatter: { title: 'Letter from Karl to Elise, Köln, 1912' },
    })
  ).request_id as string;
  await post('/api/create_person', AI, { display_name: 'Hoff, Maria' });

  // Written by serve.mjs before the server starts (the index lists only what the app wrote; the page reads the file).
  const place = 'PL-01JE2E00000000000000000PAA';
  const artifact = (
    await post('/api/create_artifact', UI, {
      display_name: 'Pocket watch',
      description: 'A silver pocket watch with an engraved lid, invented for the checks.',
      current_custodian_id: person,
      direct_execute: true,
    })
  ).artifact_id as string;
  // The app's own upload: multipart, then create_attachment with the content fields it answered.
  const form = new FormData();
  form.append('file', new Blob([Buffer.from(TINY_PNG, 'hex')], { type: 'image/png' }), 'wedding-front.png');
  const uploaded = await fetch(base + '/api/upload_attachment', { method: 'POST', body: form });
  if (!uploaded.ok) throw new Error(`/api/upload_attachment: ${uploaded.status} ${await uploaded.text()}`);
  const up = (await uploaded.json()) as Record<string, unknown>;
  const attachment_id = up.attachment_id as string;
  await post('/api/create_attachment', UI, {
    attachment_id,
    kind: up.kind,
    mime: up.mime,
    ...(up.storage === 'blob' ? { storage: 'blob' } : { local_path: up.local_path }),
    sha256: up.sha256,
    size_bytes: up.size_bytes,
    direct_execute: true,
  });
  const photo = (
    await post('/api/create_photo', UI, {
      front_attachment_id: attachment_id,
      album_ids: [album],
      date: '12 May 1898',
      place_text: 'Köln',
      direct_execute: true,
    })
  ).photo_id as string;
  const smartGroup = (
    await post('/api/smart_groups', { 'content-type': 'application/json' }, {
      name: 'Everyone named Brandt',
      description: 'The Brandt family, invented for the checks.',
      query: { text: 'Brandt' },
    })
  ).smart_group_id as string;
  const savedView = (
    (await post('/api/saved_views', { 'content-type': 'application/json' }, {
      name: 'Brandt family',
      view: { center: person, visible: [person], parent_choice: {}, pinned: {}, zoom: 1 },
      notes: '',
    })).saved_view as { id: string }
  ).id;

  const seed: Seed = { person, source, collection, album, proposal, place, artifact, photo, smartGroup, savedView };
  writeFileSync(SEED_FILE, JSON.stringify(seed, null, 2));
}
