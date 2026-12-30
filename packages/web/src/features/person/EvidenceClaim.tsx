import { Box, Typography } from '@mui/material';
import { EntityLink, ProvenanceBadge, SuretyBadge } from '../../ui';
import type { ResolvedEvidenceRef } from './use-evidence-refs';

/**
 * Renders one Evidence claim — the middle layer of the Source → Evidence
 * → Conclusion model. Composes Story 2.4 primitives:
 *   - `EntityLink` for the cited Source
 *   - `SuretyBadge` for the Evidence's own surety (often different from
 *     its Conclusion's surety — Evidence asserts what was observed, the
 *     Conclusion asserts what we believe)
 *   - `ProvenanceBadge` for AI-originated Evidence
 *
 * Defensive branches per Story 2.5 AC2 + AC7:
 *   - Source fetch failed → EntityLink fallback (ID-as-label) + caption
 *   - Source loaded but EV-... not found → caption with the broken ref
 */
function buildQualifiersCaption(q: NonNullable<ResolvedEvidenceRef['evidence']>['qualifiers']): string {
  if (!q) return '';
  const parts: string[] = [];
  if (q.recorder !== undefined && q.recorder.length > 0) {
    parts.push(`Recorded by ${q.recorder}`);
  }
  if (q.recording_date !== undefined && q.recording_date.length > 0) {
    parts.push(q.recording_date);
  }
  if (q.start_time !== undefined && q.start_time.length > 0) {
    parts.push(`from ${q.start_time}`);
  }
  if (q.end_time !== undefined && q.end_time.length > 0) {
    parts.push(`to ${q.end_time}`);
  }
  return parts.join(', ');
}

export interface EvidenceClaimProps {
  resolved: ResolvedEvidenceRef;
}

export function EvidenceClaim({ resolved }: EvidenceClaimProps) {
  // Source fetch error — the link looks the name up itself (never a bare ID), plus a caption.
  if (resolved.error !== null && resolved.source === null) {
    return (
      <Box sx={{ pl: 2, py: 0.5 }}>
        <EntityLink id={resolved.sourceId || resolved.refId} displayName={null} showId />
        <Typography variant="caption" color="text.secondary" sx={{ ml: 1 }}>
          (could not load Source)
        </Typography>
      </Box>
    );
  }
  // Source loaded but the Evidence ID isn't present (broken composite ref).
  if (resolved.source !== null && resolved.evidence === null) {
    return (
      <Box sx={{ pl: 2, py: 0.5 }}>
        <Typography variant="body2" color="text.secondary">
          Evidence {resolved.evidenceId} not found in this Source.
        </Typography>
        <Typography variant="caption" color="text.secondary">
          Source: <EntityLink id={resolved.sourceId} displayName={resolved.source.frontmatter.title ?? null} />
        </Typography>
      </Box>
    );
  }
  // Loading or fully empty — render nothing here; the FactsPanel parent
  // shows the global Skeleton state. Re-checking after the early-returns
  // ensures TS narrows correctly.
  if (resolved.source === null || resolved.evidence === null) {
    return null;
  }

  const ev = resolved.evidence;
  const source = resolved.source;
  const sourceLabel = source.frontmatter.title ?? source.frontmatter.display_name ?? null;
  const qualifiers = buildQualifiersCaption(ev.qualifiers);

  // AI provenance: Evidence-level (canonical, schema-required `created_by`)
  // wins; fall back to Source-level if Evidence somehow has no kind=agent.
  // Human-created Evidence renders no badge — the absence is the affirmative
  // signal (default = human). Story 2.5 review patch P3 replaced the
  // fragile `_provenance` lookup + Source-string parsing with this clean
  // schema-aligned path.
  const provenance =
    ev.created_by.kind === 'agent'
      ? ev.created_by
      : source.frontmatter.created_by_kind === 'agent' && source.frontmatter.created_by_agent
        ? parseAgentIdentifier(source.frontmatter.created_by_agent)
        : null;

  return (
    <Box
      sx={{
        pl: 2,
        py: 1,
        borderLeft: 2,
        borderColor: 'divider',
        mb: 1,
      }}
    >
      <Typography variant="body2">{ev.statement}</Typography>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mt: 0.5, flexWrap: 'wrap' }}>
        <Typography variant="caption" color="text.secondary">
          Source:
        </Typography>
        <EntityLink id={source.frontmatter.id} displayName={sourceLabel} />
        <SuretyBadge surety={ev.surety} size="small" />
        {provenance && <ProvenanceBadge by={provenance} />}
      </Box>
      {qualifiers && (
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5 }}>
          {qualifiers}
        </Typography>
      )}
    </Box>
  );
}

/**
 * Parse a `created_by_agent` string of the form `<model>@<version>/<prompt_template_id>`
 * back into a Provenance shape. Returns null if the format doesn't match.
 */
function parseAgentIdentifier(
  identifier: string,
): { kind: 'agent'; model: string; version: string; prompt_template_id: string } | null {
  // Format from packages/core/src/index-db/upsert.ts: `${model}@${version}/${prompt_template_id}`
  const at = identifier.indexOf('@');
  if (at === -1) return null;
  const model = identifier.slice(0, at);
  const rest = identifier.slice(at + 1);
  const slash = rest.indexOf('/');
  if (slash === -1) return null;
  const version = rest.slice(0, slash);
  const prompt_template_id = rest.slice(slash + 1);
  if (model.length === 0 || version.length === 0 || prompt_template_id.length === 0) return null;
  return { kind: 'agent', model, version, prompt_template_id };
}
