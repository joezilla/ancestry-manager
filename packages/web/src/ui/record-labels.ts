/**
 * Rootline 2.0, Story 32.4 — words for records and operations, so the UI never
 * falls back to a bare ID or a technical name (docs/ui/ui-rules.md §3.3, §3.6).
 */

const TYPE_BY_PREFIX: Array<[string, string]> = [
  ['REG-', 'region'],
  ['REL-', 'relationship'],
  ['ACQ-', 'acquisition record'],
  ['AR-', 'artifact'],
  ['AT-', 'attachment'],
  ['PL-', 'place'],
  ['SG-', 'saved search'],
  ['TV-', 'tree view'],
  ['TD-', 'to-do'],
  ['AL-', 'album'],
  ['PH-', 'photo'],
  ['CL-', 'collection'],
  ['EV-', 'evidence'],
  ['CO-', 'conclusion'],
  ['P-', 'person'],
  ['S-', 'source'],
  ['A-', 'artifact'],
  ['E-', 'event'],
  ['N-', 'note'],
];

/** "person", "source", … for an ID; "record" when the prefix is unknown. */
export function recordType(id: string): string {
  return TYPE_BY_PREFIX.find(([p]) => id.startsWith(p))?.[1] ?? 'record';
}

/** The label shown when a record's name isn't known: "Unknown person", never the ID. */
export function unknownLabel(id: string): string {
  return `Unknown ${recordType(id)}`;
}

/** Plain words for staged-write operations; the technical name stays in the provenance details. */
const OPERATION_LABELS: Record<string, string> = {
  create_person: 'New person',
  update_person_metadata: 'Change person details',
  update_person_relations: 'Change relationships',
  update_person_attachments: 'Change person’s files',
  attach_portrait_to_person: 'Set portrait',
  create_source: 'New source',
  update_source_metadata: 'Change source details',
  update_source_regions: 'Change source regions',
  update_source_attachments: 'Change source’s files',
  update_source_people: 'People on a source',
  create_artifact: 'New artifact',
  update_artifact_metadata: 'Change artifact details',
  create_place: 'New place',
  update_place: 'Change place',
  create_evidence: 'New evidence',
  update_evidence_attachments: 'Change evidence files',
  create_conclusion: 'New fact',
  update_conclusion: 'Change fact',
  delete_conclusion: 'Remove fact',
  create_note: 'New note',
  create_attachment: 'New file',
  update_attachment_transcription: 'Change transcription',
  update_attachment_metadata: 'Change file details',
  create_collection: 'New collection',
  update_collection: 'Change collection',
  update_collection_items: 'Change collection contents',
  create_album: 'New album',
  update_album: 'Change album',
  create_photo: 'New photo',
  update_photo: 'Change photo',
  mark_disambiguation_relation: 'Mark people as different',
  create_todo: 'New to-do',
  update_todo: 'Change to-do',
};

/** "Change person details" for update_person_metadata; unknown ones become "Update person metadata". */
export function operationLabel(operation: string): string {
  const known = OPERATION_LABELS[operation];
  if (known) return known;
  const words = operation.replace(/_/g, ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}
