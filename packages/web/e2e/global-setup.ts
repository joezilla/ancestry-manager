/**
 * Rootline 2.0, Story 32.6 — fill the scratch archive with invented records
 * (people, a source with a long title, a collection, an album, two proposals)
 * and write their IDs for the checks to visit.
 */
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FullConfig } from '@playwright/test';

export const SEED_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), '.seed.json');

const UI = {
  'content-type': 'application/json',
  'x-ai-model': 'human-ui',
  'x-ai-version': '1',
  'x-ai-prompt-template-id': 'e2e',
};
const AI = {
  'content-type': 'application/json',
  'x-ai-model': 'claude-e2e',
  'x-ai-version': '1',
  'x-ai-prompt-template-id': 'e2e',
};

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

  writeFileSync(
    SEED_FILE,
    JSON.stringify({ person, source, collection, album, proposal }, null, 2),
  );
}
