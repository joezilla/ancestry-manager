import { Avatar, Box, Button, Card, CardContent, Typography } from '@mui/material';
import { EntityLink } from '../../ui';
import { usePersonName } from '../source/use-person-name';
import type { PersonFrontmatter } from './types';

function initials(name: string | null | undefined): string {
  if (!name) return '?';
  const parts = name.trim().split(/\s+/);
  const first = parts[0]?.[0]?.toUpperCase() ?? '?';
  if (parts.length === 1) return first;
  const last = parts[parts.length - 1]![0]!.toUpperCase();
  return `${first}${last}`;
}

export interface MiniRelationsProps {
  relations: PersonFrontmatter['relations'] | undefined;
  onJumpToFamily: () => void;
}

const KIND_PRIORITY: Record<string, number> = {
  parent: 0,
  spouse: 1,
  partner: 1,
  child: 2,
  sibling: 3,
  guardian: 4,
  ward: 4,
  godparent: 5,
  godchild: 5,
};

const KIND_LABEL: Record<string, string> = {
  parent: 'Parent',
  spouse: 'Spouse',
  partner: 'Partner',
  child: 'Child',
  sibling: 'Sibling',
  guardian: 'Guardian',
  ward: 'Ward',
  godparent: 'Godparent',
  godchild: 'Godchild',
};

/**
 * Story 12.1 — Overview pillar. 3 prioritised family chips + jump CTA.
 */
export function MiniRelations({ relations, onJumpToFamily }: MiniRelationsProps) {
  const sorted = [...(relations ?? [])].sort((a, b) => {
    const pa = KIND_PRIORITY[a.kind] ?? 99;
    const pb = KIND_PRIORITY[b.kind] ?? 99;
    return pa - pb;
  });
  const top = sorted.slice(0, 3);

  return (
    <Card variant="outlined" data-testid="mini-relations">
      <CardContent>
        <Typography variant="overline" sx={{ color: 'var(--fg-3)' }}>
          Family
        </Typography>
        <Box sx={{ mt: 1, mb: 2, display: 'flex', flexDirection: 'column', gap: 1 }}>
          {top.length === 0 ? (
            <Typography variant="body2" color="text.secondary">
              No relations recorded yet.
            </Typography>
          ) : (
            // Story 12.1 P-MED3 (review): composite key `kind:other_id`
            // so duplicate-otherId rows (e.g. partner+spouse to same
            // person) don't produce React duplicate-key warnings.
            top.map((rel) => (
              <FamilyMiniChip
                key={`${rel.kind}:${rel.other_id}`}
                otherId={rel.other_id}
                kind={rel.kind}
              />
            ))
          )}
        </Box>
        <Button
          fullWidth
          variant="outlined"
          onClick={onJumpToFamily}
          data-testid="mini-relations-cta"
          sx={{
            backgroundColor: 'var(--primary-95)',
            borderColor: 'var(--primary-90)',
            color: 'var(--primary-30)',
          }}
        >
          View family →
        </Button>
      </CardContent>
    </Card>
  );
}

function FamilyMiniChip({ otherId, kind }: { otherId: string; kind: string }) {
  const name = usePersonName(otherId);
  const label = KIND_LABEL[kind] ?? kind;
  return (
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
      {/* Story 12.1 P-AC4 (review): per AC4 §3, each chip has avatar
          (initials) + display_name + kind kicker. */}
      <Avatar
        sx={{
          width: 28,
          height: 28,
          fontSize: 12,
          backgroundColor: 'var(--primary-95)',
          color: 'var(--primary-30)',
        }}
      >
        {initials(name ?? otherId)}
      </Avatar>
      <Typography variant="overline" sx={{ color: 'var(--fg-3)', minWidth: 60 }}>
        {label}
      </Typography>
      <Typography variant="body2" component="span" sx={{ minWidth: 0 }}>
        <EntityLink id={otherId} displayName={name} />
      </Typography>
    </Box>
  );
}
