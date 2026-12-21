/** Epic 24 — MCP read tools for albums and photos. */
import type { ServerContext } from '../context.js';
import { validationProblem, type ProblemDetails } from '../problem-details.js';
import { getAlbum, getPhoto, listAlbums, searchPhotos } from './read.js';
import { ALBUM_ID_RE, PHOTO_ID_RE, parsePhotoFilter } from './filter.js';

const U = '[0-9A-HJKMNP-TV-Z]{26}';

export const PHOTO_READ_TOOL_DEFS = [
  {
    name: 'list_albums',
    description: 'All photo albums, flat (parent_id gives the nesting), with photo counts and covers.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'get_album',
    description: 'One album: title, description, where it sits (breadcrumb), its sub-albums and its photos in order (summaries; use get_photo for details).',
    inputSchema: { type: 'object', properties: { album_id: { type: 'string', pattern: `^AL-${U}$` } }, required: ['album_id'], additionalProperties: false },
  },
  {
    name: 'get_photo',
    description:
      "One photo: front and back image attachment ids (read the images with your attachment tools), date, place, people (face id, person or label, face box), events it shows, the back's transcription, notes, albums, and event_options (facts of the people tagged, to link with update_photo events).",
    inputSchema: { type: 'object', properties: { photo_id: { type: 'string', pattern: `^PH-${U}$` } }, required: ['photo_id'], additionalProperties: false },
  },
  {
    name: 'find_photos',
    description:
      'Find photos: of a person (person_id), at a place (place_ref), showing an event (event: P-…#CO-… fact, E-… event, or a bare P-… for any of their facts), in an album, with nobody tagged (untagged), or with a back image that has not been transcribed yet (back_untranscribed).',
    inputSchema: {
      type: 'object',
      properties: {
        person_id: { type: 'string', pattern: `^P-${U}$` },
        place_ref: { type: 'string', pattern: `^PL-${U}$` },
        event: { type: 'string' },
        album_id: { type: 'string', pattern: `^AL-${U}$` },
        untagged: { type: 'boolean' },
        back_untranscribed: { type: 'boolean' },
        limit: { type: 'integer', minimum: 1, maximum: 500 },
        offset: { type: 'integer', minimum: 0 },
      },
      additionalProperties: false,
    },
  },
] as const;

export const PHOTO_READ_TOOL_NAMES = new Set<string>(PHOTO_READ_TOOL_DEFS.map((t) => t.name));

export async function executePhotoReadTool(ctx: ServerContext, name: string, requestId: string, args: Record<string, unknown>): Promise<unknown | ProblemDetails> {
  const { _request_id: _ignored, ...a } = args;
  switch (name) {
    case 'list_albums':
      return listAlbums(ctx);
    case 'get_album': {
      if (typeof a.album_id !== 'string' || !ALBUM_ID_RE.test(a.album_id)) return validationProblem(requestId, 'get_album: album_id must be AL-<ULID>');
      return (await getAlbum(ctx, a.album_id)) ?? validationProblem(requestId, `get_album: no album ${a.album_id}`);
    }
    case 'get_photo': {
      if (typeof a.photo_id !== 'string' || !PHOTO_ID_RE.test(a.photo_id)) return validationProblem(requestId, 'get_photo: photo_id must be PH-<ULID>');
      return (await getPhoto(ctx, a.photo_id)) ?? validationProblem(requestId, `get_photo: no photo ${a.photo_id}`);
    }
    case 'find_photos': {
      const f = parsePhotoFilter(a);
      if (typeof f === 'string') return validationProblem(requestId, `find_photos: ${f}`);
      return searchPhotos(ctx, f);
    }
  }
  return validationProblem(requestId, `unknown tool ${name}`);
}
