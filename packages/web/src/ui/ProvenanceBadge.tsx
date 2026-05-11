import { Chip, Tooltip } from '@mui/material';
import PersonIcon from '@mui/icons-material/Person';
import AutoAwesomeIcon from '@mui/icons-material/AutoAwesome';

/**
 * Mirrors `Provenance` from `packages/core/src/types/frontmatter.ts`. The
 * web package has no runtime dep on core (architecture rule), so we
 * duplicate the shape here. Update both sides if it changes.
 */
export type Provenance =
  | { kind: 'human' }
  | {
      kind: 'agent';
      model: string;
      version?: string;
      prompt_template_id?: string;
    };

export interface ProvenanceBadgeProps {
  by: Provenance;
}

/**
 * Distinguishes human vs AI-peer authorship.
 *
 * **AI-as-peer framing (project-context.md Top-10 Rule 6):** the agent badge
 * label is the literal model name (e.g., "claude-sonnet-4-7"), NOT "AI",
 * "Bot", or "Assistant". The Tooltip's full text is a structured identifier
 * `<model>@<version>/<prompt_template_id>` — no human-language framing.
 */
export function ProvenanceBadge({ by }: ProvenanceBadgeProps) {
  if (by.kind === 'human') {
    return (
      <Chip
        icon={<PersonIcon />}
        label="Human"
        size="small"
        variant="outlined"
        aria-label="provenance: human"
      />
    );
  }
  // Agent branch — render structured details in the Tooltip, model name as
  // the visible label.
  //
  // Story 2.4 patch P6: build tooltip explicitly across the 4 combinations
  // so a missing `version` doesn't produce ambiguous `model/template`
  // (looks like a file path). Use parenthesized labels when only one of
  // version/template is present.
  let tooltip: string;
  if (by.version !== undefined && by.prompt_template_id !== undefined) {
    tooltip = `${by.model}@${by.version}/${by.prompt_template_id}`;
  } else if (by.version !== undefined) {
    tooltip = `${by.model}@${by.version}`;
  } else if (by.prompt_template_id !== undefined) {
    tooltip = `${by.model} (template=${by.prompt_template_id})`;
  } else {
    tooltip = by.model;
  }
  return (
    <Tooltip title={tooltip} describeChild placement="top">
      <Chip
        icon={<AutoAwesomeIcon />}
        label={by.model}
        size="small"
        variant="outlined"
        aria-label={`provenance: ${by.model}`}
      />
    </Tooltip>
  );
}
