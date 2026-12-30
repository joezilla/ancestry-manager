/** MCP read tools for collections and the people on a source. */
import type { ServerContext } from '../context.js';
import { validationProblem, type ProblemDetails } from '../problem-details.js';
import { COLLECTION_ID_RE, SOURCE_ID_RE, getCollection, getSourcePeople, listCollections, parseCollectionFilter } from './read.js';

const U = '[0-9A-HJKMNP-TV-Z]{26}';

export const COLLECTION_READ_TOOL_DEFS = [
  {
    name: 'list_collections',
    description: 'All collections of sources, flat (parent_id gives the nesting), with how many sources and sub-collections each holds.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'get_collection',
    description:
      "One collection: title, description, breadcrumb, sub-collections, and its sources sorted by document date (the date the document was written, e.g. a letter's date; undated last), each with its people and roles. Filter by person_id (optionally one role: writer, recipient, mentioned) and year; include_subcollections also lists the sources of every collection below it. Also returns the filter options: the people (with counts) and years that occur. Paged with limit (default 200, max 1000) and offset.",
    inputSchema: {
      type: 'object',
      properties: {
        collection_id: { type: 'string', pattern: `^CL-${U}$` },
        person_id: { type: 'string', pattern: `^P-${U}$` },
        role: { type: 'string', enum: ['writer', 'recipient', 'mentioned'] },
        year: { type: 'integer', minimum: 1, maximum: 9999 },
        include_subcollections: { type: 'boolean' },
        limit: { type: 'integer', minimum: 1, maximum: 1000 },
        offset: { type: 'integer', minimum: 0 },
      },
      required: ['collection_id'],
      additionalProperties: false,
    },
  },
  {
    name: 'get_source_people',
    description:
      "The people on a source and their roles (writer, recipient, mentioned), the source's document date, and the collections it is in. Change them with update_source_people (and the date with update_source_metadata document_date).",
    inputSchema: { type: 'object', properties: { source_id: { type: 'string', pattern: `^S-${U}$` } }, required: ['source_id'], additionalProperties: false },
  },
] as const;

export const COLLECTION_READ_TOOL_NAMES = new Set<string>(COLLECTION_READ_TOOL_DEFS.map((t) => t.name));

export async function executeCollectionReadTool(ctx: ServerContext, name: string, requestId: string, args: Record<string, unknown>): Promise<unknown | ProblemDetails> {
  const { _request_id: _ignored, ...a } = args;
  switch (name) {
    case 'list_collections':
      return listCollections(ctx);
    case 'get_collection': {
      if (typeof a.collection_id !== 'string' || !COLLECTION_ID_RE.test(a.collection_id)) return validationProblem(requestId, 'get_collection: collection_id must be CL-<ULID>');
      const { collection_id, ...rest } = a;
      const f = parseCollectionFilter(rest);
      if (typeof f === 'string') return validationProblem(requestId, `get_collection: ${f}`);
      return (await getCollection(ctx, collection_id, f)) ?? validationProblem(requestId, `get_collection: no collection ${collection_id}`);
    }
    case 'get_source_people': {
      if (typeof a.source_id !== 'string' || !SOURCE_ID_RE.test(a.source_id)) return validationProblem(requestId, 'get_source_people: source_id must be S-<ULID>');
      return (await getSourcePeople(ctx, a.source_id)) ?? validationProblem(requestId, `get_source_people: no source ${a.source_id}`);
    }
  }
  return validationProblem(requestId, `unknown tool ${name}`);
}
