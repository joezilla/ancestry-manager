/**
 * How the app renders free text an MCP client writes (note bodies, artifact
 * descriptions, entity bodies), stated once and reused in the tool
 * descriptions and the server's MCP instructions so they can't drift apart.
 * Must match packages/web/src/ui/Markdown.tsx.
 */
export const MARKDOWN_SUPPORT =
  'Rendered as GitHub-flavored Markdown: headings, **bold**, *italic*, ~~strikethrough~~, lists, ' +
  'task lists (- [ ] / - [x]), tables, blockquotes, `code` and fenced code blocks, [links](https://…). ' +
  'A single line break is kept as a line break. Raw HTML is not rendered. ' +
  'Cite archive records inline with [[person:P-…]], [[source:S-…]], [[source:S-…#EV-…]] (an Evidence item) ' +
  'or [[place:PL-…]]; add |Text to set the link text, e.g. [[person:P-…|Otto]]. Citations become links in the app ' +
  '(not inside code spans or code blocks).';

/** The server-level MCP instructions (sent in the initialize result). */
export const MCP_SERVER_INSTRUCTIONS = [
  'ancestry-manager: a personal genealogy archive (people, relationships, sources with evidence, places, events, ' +
    'artifacts, attachments) kept as plain-text files in a git repository. You work in it as a research peer.',
  'Read tools (get_entity, query, search, list_staged_writes, list_batches) return records directly. ' +
    'Write tools propose changes: on main each is staged for the researcher to approve or reject in the app\'s Review queue, ' +
    'and every write carries a _provenance envelope (model, version, prompt_template_id). Group related writes with ' +
    'start_batch / end_batch. You may also approve: approve_staged_write for one write, bulk_approve_staged_writes ' +
    'for a whole batch (batch_id) or a list of ids; bulk_reject_staged_writes likewise. A write can only reference ' +
    'records that already exist, so when drafting a sub-tree, stage and approve the people first, then their ' +
    'relationships, notes and evidence in a second batch.',
  'Files: upload_attachment takes a file as base64 (up to 25 MB; it is stored at once, not staged), then ' +
    'create_attachment with the returned fields and attach_to_entity to link it; give all three the same _batch_id.',
  'Transcriptions: put the transcription of a document (PDF, scan) on the attachment itself with ' +
    'update_attachment_transcription (Markdown); do not upload it as a separate file. Translations: ' +
    'update_attachment_translation with a language code (en, de…), one per language; read with get_attachment_translation.',
  'Photos: albums (list_albums, get_album) hold photos (get_photo, find_photos). A photo has a front and often a back ' +
    'with handwriting. To transcribe a back: find_photos back_untranscribed, read the back image, then update_photo with ' +
    'back_text {text as written, language, translation} and quote the handwriting in your reasoning; propose people it ' +
    'names with people_add (person_id, or a label if unsure) and the date or place it gives. Link what a photo shows with ' +
    'events (a person\'s fact P-…#CO-…, see event_options in get_photo). New photos: upload_attachment + ' +
    'create_attachment, then create_photo with album_ids.',
  'Collections: a collection (list_collections, get_collection) is a titled set of sources, e.g. a family\'s letters; ' +
    'collections nest. get_collection lists the sources by document date and filters by person, role and year. ' +
    'create_collection, update_collection and update_collection_items (add or remove sources and sub-collections) never ' +
    'change a source itself. Record a document\'s date with update_source_metadata document_date (a DateValue), and ' +
    'who wrote it, received it or is mentioned in it with update_source_people (roles writer, recipient, mentioned; ' +
    'read with get_source_people); these roles are separate from evidence. All of them are safe to re-run: a call ' +
    'that changes nothing answers unchanged, a duplicate create answers exists, and a repeat of a pending proposal ' +
    'answers already_proposed.',
  'Quality: get_tree_quality shows how solid the tree is and what to fix first (your line weighted most); ' +
    'pass person_id for one person\'s checklist.',
  'To-dos: when you find something missing, inconsistent, duplicated or unsourced about a record, flag it with add_todo ' +
    '(check list_todos first to avoid duplicates) and close it with update_todo (status done + resolution) once fixed. ' +
    'To-dos are written directly, not staged.',
  'Branches: the archive has a main branch (the research) and may have others for experiments and imports. Every ' +
    'tool takes an optional branch; without it you work on main, where your writes are staged for review as described ' +
    'above. For bulk or coherent work (an import, a family line, more than about 20 writes), open a branch first ' +
    '(`open_branch`), pass `branch` on every call, and call `request_branch_review` when done. Your branch is named ' +
    'ai/<you>/<title>; on it your writes apply at once (status "applied", nothing is staged), main stays untouched, ' +
    'and the researcher reviews and merges it record by record. start_batch with the same branch groups the work; ' +
    'discard_branch throws one of your branches away (its last state is kept as a tag). list_branches lists them, ' +
    'with who opened each and whether review was requested; branches waiting for review appear in the researcher\'s review queue ' +
    'beside proposals, and list_branches with review_requested: true lists them. get_branch_changes shows what a branch ' +
    'changed since it left main; diff_entity compares one record between two points (main, a branch, a snapshot, a commit). ' +
    'The owner (or an agent that may approve) merges a branch into main record by record with merge_branch: first ' +
    'dry_run: true for the plan and its conflicts, then the dry run\'s tip, a decision per record (or all: "approve" for ' +
    'those without conflicts) with reasoning, and resolutions per conflict path. update_branch_from_main brings main\'s newer changes into your branch; ' +
    'list_merges lists the merges and undo_merge puts one back (or one record of it). ' +
    'A hypothesis branch (hypo/<slug>, opened by the researcher to try one alternative) takes writes like any branch when ' +
    'you are asked to work on it; compare a person with diff_entity from main to it; it is promoted with merge_branch or ' +
    'abandoned with discard_branch and the reasons. ' +
    'A branch named work/<user>/… is that person\'s workspace: only they (and their own tokens) and the owner write on it ' +
    '(anyone else gets 403 not_your_branch); it is reviewed and merged into main like any branch. A person with a workspace ' +
    'can\'t change main directly: their writes there stay proposals, and approving, merging and to-dos on main are refused ' +
    '(403 workspace_only). ' +
    'Snapshots name a point of the research: take one with create_snapshot (with your reasoning) before a large import or a ' +
    'risky change; list_snapshots lists them; pass branch: "snap/<slug>" to read the archive as it was then (read-only).',
  'Retries: pass _request_id (a fresh ULID per logical write) on every write. Retrying the identical call with the ' +
    'same _request_id returns the original result instead of staging a duplicate; reusing it with different arguments, ' +
    'or on another branch, is refused with 409. approve_staged_write and reject_staged_write take approval_request_id / rejection_request_id ' +
    'for the same purpose.',
  `Text formatting for notes (create_note body), artifact descriptions and entity bodies: ${MARKDOWN_SUPPORT} ` +
    'In create_note, do not start a line with "## Note (": that header is reserved for the note sections the server writes.',
].join('\n\n');
