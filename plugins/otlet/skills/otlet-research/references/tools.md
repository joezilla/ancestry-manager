# Which tool for which task

Bare server names; in Claude Code each is `mcp__plugin_otlet_otlet__<name>` (use only that prefix).
Tools take an optional `branch`, except `open_branch`; the branch tools `discard_branch`,
`merge_branch`, `update_branch_from_main` and `request_branch_review` take the branch in `name`. The
server's own tool descriptions give the arguments; read them when unsure. A tool named here but
missing from your tool list means the server is older than this plugin (it needs Otlet 3.0.0 or
later) or the token can't use it: tell the researcher.

## Find and read (never staged)

| Task | Tools |
|---|---|
| Find a person, source or place by name or words | `search` (full text), `query` (by type, tags, dates) |
| Read one record (person, source, attachment, to-do…) | `get_entity` |
| What to fix first; one person's checklist | `get_tree_quality` (no arguments, or `person_id`, or `check`) |
| Open research questions | `list_todos` |
| Who wrote, received or is named in a source | `get_source_people` |
| Collections, albums, photos | `list_collections`, `get_collection`, `list_albums`, `get_album`, `get_photo`, `find_photos` |
| A translation of a document | `get_attachment_translation` |
| What is waiting for review | `list_staged_writes`, `list_batches` |
| Branches, snapshots, merges | `list_branches`, `get_branch_changes`, `diff_entity`, `list_snapshots`, `list_merges` |

## Propose (staged on main, applied on a branch)

| Task | Tools |
|---|---|
| A new person | `create_person` |
| A person's name, sex, living flag, tags | `update_person_metadata` |
| A fact (born, married, died, occupation, residence…) | `create_conclusion`, `update_conclusion`, `delete_conclusion` |
| Parent, spouse, child | `update_person_relations` |
| Two people with the same name | `mark_disambiguation_relation` |
| A source and what it says | `create_source`, `create_evidence`, `update_source_metadata` |
| A note on a record | `create_note` |
| A place | `update_place_metadata` |
| An heirloom | `create_artifact`, `update_artifact_metadata` |
| Files on records | `create_attachment`, `attach_to_entity`, `update_evidence_attachments`, `update_source_attachments`, `update_person_attachments`, `attach_portrait_to_person` |
| Transcribe or translate a document | `update_attachment_transcription`, `update_attachment_translation` |
| Who is on a source, a document's date | `update_source_people`, `update_source_metadata` |
| Regions on a scan | `update_source_regions` |
| Photos, albums, collections | `create_photo`, `update_photo`, `create_album`, `update_album`, `update_album_items`, `create_collection`, `update_collection`, `update_collection_items` |

Documents, photos and collections have their own workflows (upload, attachment, transcription,
photo backs, document dates): see the **document-to-evidence** and **photos-and-collections**
skills, which follow the server's instructions for them.

## Written at once

| Task | Tools |
|---|---|
| Flag and close research questions | `add_todo`, `update_todo` |
| Upload a file (then `create_attachment`) | `upload_attachment` |
| Group writes | `start_batch`, `end_batch` |
| Name a point of the research | `create_snapshot` |
| Your own branch | `open_branch`, `request_branch_review`, `discard_branch`, `update_branch_from_main` |
| GEDCOM 7 export (local mode only; with sign-in the researcher exports from the app) | `export_gedcom_7` |

## Only when the researcher asks

| Task | Tools |
|---|---|
| Approve or reject proposals | `approve_staged_write`, `reject_staged_write`, `bulk_approve_staged_writes`, `bulk_reject_staged_writes` |
| Merge or undo a merge | `merge_branch` (dry run first), `undo_merge` |

Over MCP you can't delete a record. The one removal is `delete_conclusion`, which proposes removing a
single fact from a person, and only with the researcher's OK. Photos, albums and collections the
researcher deletes in the app; people, sources and places can't be deleted in Otlet today, in the app
or over MCP. See the `tree-maintenance` skill.
