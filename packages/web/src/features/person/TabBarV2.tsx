import { Box, Tab, Tabs, Tooltip, useTheme } from '@mui/material';
import { Icon } from '../../ui';

export type PersonTabId =
  | 'overview'
  | 'facts'
  | 'family'
  | 'evidence'
  | 'documents'
  | 'gallery'
  | 'heirlooms'
  | 'notes'
  | 'todos'
  | 'review'
  | 'lifestory';

/**
 * Tabs that can be opened from the URL (`?tab=…`). 'lifestory' is locked, so
 * it is not linkable; 'overview' is the default and has no parameter.
 */
export const LINKABLE_PERSON_TABS: readonly PersonTabId[] = [
  'overview',
  'facts',
  'family',
  'evidence',
  'documents',
  'gallery',
  'heirlooms',
  'notes',
  'todos',
  'review',
];

/** The tab named by a `?tab=` value, or 'overview' for anything unknown. */
export function parsePersonTab(value: string | null): PersonTabId {
  return value && (LINKABLE_PERSON_TABS as readonly string[]).includes(value) ? (value as PersonTabId) : 'overview';
}

export interface TabBarV2Props {
  active: PersonTabId;
  onChange: (next: PersonTabId) => void;
  counts: {
    facts: number;
    family: number;
    evidence: number;
    /** Sources naming the person as writer, recipient or mentioned. */
    documents?: number;
    gallery: number;
    heirlooms: number;
    notes: number;
    todos: number;
    review: number;
  };
}

interface TabDef {
  id: PersonTabId;
  label: string;
  /** When omitted, no badge is rendered for this tab. */
  count?: number;
  disabled?: boolean;
  /** When set, the badge uses the tertiary palette (AI/staged colour family). */
  tertiary?: boolean;
}

/**
 * Story 12.1 — Sticky 7-tab bar for the Person page.
 *
 * The eighth tab "Life story" is locked (disabled with a lock icon) per
 * design — it represents a future LLM-generated narrative surface that
 * isn't part of MVP scope.
 *
 * The bar pins below the AppShell `<Toolbar />` (height 64px) via
 * `position: sticky; top: 64px`. We render the tabs inside an MUI
 * `<Tabs>` for accessibility (role=tablist, keyboard navigation, focus
 * ring) and apply the design's amber count-badge styling via a sx prop
 * on each `<Tab>`.
 */
export function TabBarV2({ active, onChange, counts }: TabBarV2Props) {
  const theme = useTheme();

  const tabs: TabDef[] = [
    { id: 'overview', label: 'Overview' },
    { id: 'facts', label: 'Facts', count: counts.facts },
    { id: 'family', label: 'Family', count: counts.family },
    { id: 'evidence', label: 'Evidence', count: counts.evidence },
    { id: 'documents', label: 'Documents', ...(counts.documents !== undefined ? { count: counts.documents } : {}) },
    { id: 'gallery', label: 'Gallery', count: counts.gallery },
    { id: 'heirlooms', label: 'Heirlooms', count: counts.heirlooms },
    { id: 'notes', label: 'Notes', count: counts.notes },
    { id: 'todos', label: 'To-dos', count: counts.todos },
    { id: 'review', label: 'Review queue', count: counts.review, tertiary: true },
    { id: 'lifestory', label: 'Life story', disabled: true },
  ];

  return (
    <Box
      data-testid="tab-bar-v2"
      sx={{
        position: 'sticky',
        // Rootline 2.0, Story 32.5 (docs/ui/ui-rules.md §4.6): the page scrolls inside the shell, so stick
        // at its top (below the section sub-navigation when there is one), not 64px down.
        top: 'var(--sh-sticky-top, 0px)',
        zIndex: theme.zIndex.appBar - 1,
        backgroundColor: 'var(--surface)',
        borderBottom: '1px solid var(--border-1)',
        mb: 3,
      }}
    >
      <Tabs
        value={active}
        onChange={(_, v: PersonTabId) => onChange(v)}
        aria-label="Person sections"
        variant="scrollable"
        scrollButtons="auto"
        allowScrollButtonsMobile
        textColor="inherit"
        slotProps={{
          indicator: { sx: { backgroundColor: 'var(--primary-40)', height: 2 } },
        }}
        sx={{
          '& .MuiTab-root': {
            textTransform: 'none',
            fontWeight: 500,
            color: 'var(--fg-2)',
            minHeight: 48,
            '&.Mui-selected': { color: 'var(--primary-30)', fontWeight: 600 },
            '&:hover': { backgroundColor: 'var(--primary-95)' },
          },
        }}
      >
        {tabs.map((t) => {
          const showBadge = typeof t.count === 'number' && t.count > 0;
          const badgeBg = t.tertiary ? 'var(--tertiary-90)' : 'var(--secondary-90)';
          const badgeFg = t.tertiary ? 'var(--tertiary-30)' : 'var(--secondary-30)';
          const labelNode = t.disabled ? (
            <Tooltip title="Coming soon — Life story is a future LLM narrative surface">
              <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.75 }}>
                {t.label}
                <Icon name="lock" />
              </Box>
            </Tooltip>
          ) : (
            <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.75 }}>
              {t.label}
              {showBadge && (
                <Box
                  component="span"
                  data-testid={`tab-count-${t.id}`}
                  sx={{
                    px: 0.75,
                    py: 0,
                    borderRadius: 999,
                    backgroundColor: badgeBg,
                    color: badgeFg,
                    fontSize: 'var(--text-label)',
                    fontWeight: 600,
                    lineHeight: 1.4,
                    minWidth: 20,
                    textAlign: 'center',
                  }}
                >
                  {t.count}
                </Box>
              )}
            </Box>
          );
          return (
            <Tab
              key={t.id}
              value={t.id}
              label={labelNode}
              disabled={t.disabled === true}
              data-testid={`tab-${t.id}`}
            />
          );
        })}
      </Tabs>
    </Box>
  );
}
