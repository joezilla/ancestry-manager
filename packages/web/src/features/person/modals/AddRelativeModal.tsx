import { useCallback, useRef, useState } from 'react';
import {
  Box,
  Button,
  TextField,
  Typography,
} from '@mui/material';
import { useQueryClient } from '@tanstack/react-query';
import {
  createPerson,
  updatePersonRelations,
  type CreatedPersonResponse,
  type PersonSex,
  type RelationKind,
  type Surety,
} from '../../../api/entities';
import { newRequestId } from '../../../api';
import {
  Icon,
  PersonPicker,
  ProblemDetailsDisplay,
  QualifierEditor,
  RelationKindPicker,
  SuretyControl,
  type RelationQualifiersValue,
} from '../../../ui';
import { invalidatePersonQueries } from '../person-query-keys';
import { AutoMirrorCheckbox } from '../edit/AutoMirrorCheckbox';
import { ModalShell } from './ModalShell';

/**
 * Story 12.7 AC4 — `<AddRelativeModal>`: parameterized by `kind`
 * quick-add for one relation, with two modes:
 *
 *   - "From your tree": embeds `<PersonPicker>` (Story 12.6) → fires
 *     `updatePersonRelations({action:'add', kind, other_id, auto_mirror})`.
 *   - "Create new": mini Person form → `createPerson({direct_execute: true})`
 *     → chains `updatePersonRelations({action:'add', kind, other_id: <new id>})`.
 *
 * Shared relationship-details: SuretyControl + QualifierEditor (start/end/end_reason)
 * + reasoning textarea + AutoMirrorCheckbox (default checked).
 */

interface AddRelConfig {
  title: string;
  subtitle: string;
  icon: string;
  reverseKind: string; // text for auto-mirror copy
}

const ADD_REL_CONFIG: Partial<Record<RelationKind, AddRelConfig>> = {
  parent: {
    title: 'Add a parent',
    subtitle: 'A parent — biological, adoptive, or step.',
    icon: 'family_restroom',
    reverseKind: 'child',
  },
  child: {
    title: 'Add a child',
    subtitle: 'A child — biological, adopted, or step.',
    icon: 'child_care',
    reverseKind: 'parent',
  },
  sibling: {
    title: 'Add a sibling',
    subtitle: 'A brother, sister, half-sibling, or step-sibling.',
    icon: 'groups',
    reverseKind: 'sibling',
  },
  spouse: {
    title: 'Add a spouse',
    subtitle: 'A spouse — marriage, civil partnership, common-law.',
    icon: 'favorite',
    reverseKind: 'spouse',
  },
  partner: {
    title: 'Add a partner',
    subtitle: 'A partner — long-term commitment without marriage.',
    icon: 'diversity_1',
    reverseKind: 'partner',
  },
  guardian: {
    title: 'Add a guardian',
    subtitle: 'A legal or de-facto guardian.',
    icon: 'shield_person',
    reverseKind: 'ward',
  },
  ward: {
    title: 'Add a ward',
    subtitle: 'Someone in this person’s legal or de-facto care.',
    icon: 'supervised_user_circle',
    reverseKind: 'guardian',
  },
  godparent: {
    title: 'Add a godparent',
    subtitle: 'A spiritual or religious sponsor.',
    icon: 'church',
    reverseKind: 'godchild',
  },
  godchild: {
    title: 'Add a godchild',
    subtitle: 'Someone this person sponsored religiously or spiritually.',
    icon: 'water_drop',
    reverseKind: 'godparent',
  },
};

const SEX_OPTIONS: ReadonlyArray<{ id: PersonSex; label: string; icon: string }> = [
  { id: 'female', label: 'Female', icon: 'female' },
  { id: 'male', label: 'Male', icon: 'male' },
  { id: 'other', label: 'Other', icon: 'transgender' },
  { id: 'unknown', label: 'Unknown', icon: 'help' },
];

export interface AddRelativeModalProps {
  open: boolean;
  onClose: () => void;
  focalPersonId: string;
  focalPersonName?: string | null;
  kind: RelationKind;
  /**
   * Story 12.7 review patch (AC15) — when set, the RelationKindPicker
   * inside the modal locks to this subset. FamilyTab's primary sections
   * pass single-kind locks; the Spouses & partners section passes
   * `['spouse', 'partner']`; the Extended section passes the 4 extended
   * kinds; omit for fully-selectable (unused today).
   */
  lockedTo?: ReadonlyArray<RelationKind>;
}

export function AddRelativeModal({
  open,
  onClose,
  focalPersonId,
  focalPersonName,
  kind: initialKind,
  lockedTo,
}: AddRelativeModalProps) {
  const queryClient = useQueryClient();
  // Review patch (HIGH-AC15): kind is now in-modal state seeded from the
  // prop, editable via RelationKindPicker (constrained by lockedTo).
  const [kind, setKind] = useState<RelationKind>(initialKind);
  const cfg = ADD_REL_CONFIG[kind] ?? ADD_REL_CONFIG.parent!;

  const [mode, setMode] = useState<'existing' | 'new'>('existing');
  const [selectedId, setSelectedId] = useState<string | null>(null);

  // New-person fields.
  const [given, setGiven] = useState('');
  const [surname, setSurname] = useState('');
  const [birthYear, setBirthYear] = useState('');
  const [deathYear, setDeathYear] = useState('');
  const [sex, setSex] = useState<PersonSex>('unknown');

  // Relationship details.
  const [surety, setSurety] = useState<Surety>('medium');
  const [qualifiers, setQualifiers] = useState<RelationQualifiersValue>({});
  const [reasoning, setReasoning] = useState('');
  const [autoMirror, setAutoMirror] = useState(true);

  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<unknown>(null);

  // Review patch (HIGH-P6): idempotency tracking for the new-mode chain.
  // Without this, retry-after-failure of updatePersonRelations would
  // re-fire createPerson(direct_execute) → duplicate Person records.
  const stagedOpsRef = useRef<Set<string>>(new Set());
  const createdPersonIdRef = useRef<string | null>(null);

  const reset = useCallback(() => {
    setMode('existing');
    setSelectedId(null);
    setGiven('');
    setSurname('');
    setBirthYear('');
    setDeathYear('');
    setSex('unknown');
    setKind(initialKind);
    setSurety('medium');
    setQualifiers({});
    setReasoning('');
    setAutoMirror(true);
    setSubmitting(false);
    setSubmitError(null);
    stagedOpsRef.current = new Set();
    createdPersonIdRef.current = null;
  }, [initialKind]);

  const handleClose = useCallback(() => {
    if (submitting) return;
    reset();
    onClose();
  }, [submitting, reset, onClose]);

  const canSave =
    mode === 'existing' ? selectedId !== null : given.trim().length > 0;

  async function handleSave() {
    if (!canSave) return;
    setSubmitting(true);
    setSubmitError(null);
    try {
      let otherId: string;
      if (mode === 'existing') {
        otherId = selectedId!;
      } else {
        // Review patch (HIGH-P6): persist the createdPersonId across
        // retries so a retry-after-updatePersonRelations-failure doesn't
        // duplicate the Person. createPerson(direct_execute) is an
        // IMMEDIATE write; duplicates are real new entries on disk.
        if (createdPersonIdRef.current === null && !stagedOpsRef.current.has('createPerson')) {
          // Review patch (LOW-AC4-displayName): compose as natural
          // "Given Surname" to match the codebase's display_name
          // convention (e.g., "Otto Reppot" in test fixtures), not the
          // phonebook "Surname, Given" order. Trim + filter empties.
          const displayName = [given.trim(), surname.trim()].filter(Boolean).join(' ');
          const personResult = await createPerson(
            {
              display_name: displayName,
              sex,
              living: deathYear.trim().length === 0,
              direct_execute: true,
            },
            newRequestId(),
          );
          // Review patch (LOW-P32): type-guard instead of `as` cast.
          const data = personResult.data as Partial<CreatedPersonResponse>;
          if (data.status !== 'created' || typeof data.person_id !== 'string') {
            throw new Error('createPerson direct_execute did not return person_id');
          }
          createdPersonIdRef.current = data.person_id;
          stagedOpsRef.current.add('createPerson');
        }
        otherId = createdPersonIdRef.current!;
      }
      if (!stagedOpsRef.current.has('updateRelations')) {
        const addArgs = {
          entity_id: focalPersonId,
          action: 'add' as const,
          kind,
          other_id: otherId,
          surety,
          auto_mirror: autoMirror,
          ...(Object.keys(qualifiers).length > 0 ? { qualifiers } : {}),
          ...(reasoning.trim().length > 0 ? { reasoning: reasoning.trim() } : {}),
        };
        await updatePersonRelations(addArgs, newRequestId());
        stagedOpsRef.current.add('updateRelations');
      }

      invalidatePersonQueries(queryClient, focalPersonId);
      void queryClient.invalidateQueries({
        queryKey: ['staged-writes', 'by-target', focalPersonId, 'proposed'],
      });
      reset();
      onClose();
    } catch (err) {
      setSubmitError(err);
      setSubmitting(false);
    }
  }

  return (
    <ModalShell
      open={open}
      onClose={handleClose}
      overline={cfg.title}
      title={`Who joins ${focalPersonName ?? "this person"}'s family?`}
      subtitle={cfg.subtitle}
      testId="add-relative-modal"
      maxWidth="md"
      footer={
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
          <Box sx={{ flex: 1, color: 'var(--fg-3)', fontSize: 12 }}>
            added by you · joins {focalPersonName ?? 'this person'}&apos;s family
          </Box>
          <Button onClick={handleClose} disabled={submitting} data-testid="add-relative-cancel">
            Cancel
          </Button>
          <Button
            variant="contained"
            startIcon={<Icon name="person_add" />}
            onClick={() => void handleSave()}
            disabled={!canSave || submitting}
            data-testid="add-relative-save"
            sx={{
              backgroundColor: 'var(--primary-40)',
              '&:hover': { backgroundColor: 'var(--primary-30)' },
            }}
          >
            {submitting
              ? 'Saving…'
              : mode === 'new'
                ? 'Create & link'
                : 'Add to family'}
          </Button>
        </Box>
      }
    >
      {/* Mode toggle */}
      <Box
        data-testid="add-relative-mode-toggle"
        sx={{ display: 'flex', gap: 1, mb: 0.5 }}
      >
        <Box
          role="button"
          tabIndex={0}
          onClick={() => setMode('existing')}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') setMode('existing');
          }}
          data-testid="add-relative-mode-existing"
          data-active={mode === 'existing' ? 'true' : undefined}
          aria-pressed={mode === 'existing'}
          sx={{
            flex: 1,
            p: 2,
            border: '1px solid var(--border-1)',
            borderRadius: 'var(--radius-md, 12px)',
            backgroundColor: mode === 'existing' ? 'var(--primary-95)' : 'var(--neutral-99)',
            color: mode === 'existing' ? 'var(--primary-30)' : 'var(--fg-2)',
            cursor: 'pointer',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: 0.5,
            fontWeight: mode === 'existing' ? 600 : 500,
            transition: 'all 120ms ease',
          }}
        >
          <Icon name="person_search" />
          From your tree
          <Typography variant="caption" sx={{ color: 'var(--fg-3)' }}>
            already recorded
          </Typography>
        </Box>
        <Box
          role="button"
          tabIndex={0}
          onClick={() => setMode('new')}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') setMode('new');
          }}
          data-testid="add-relative-mode-new"
          data-active={mode === 'new' ? 'true' : undefined}
          aria-pressed={mode === 'new'}
          sx={{
            flex: 1,
            p: 2,
            border: '1px solid var(--border-1)',
            borderRadius: 'var(--radius-md, 12px)',
            backgroundColor: mode === 'new' ? 'var(--primary-95)' : 'var(--neutral-99)',
            color: mode === 'new' ? 'var(--primary-30)' : 'var(--fg-2)',
            cursor: 'pointer',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: 0.5,
            fontWeight: mode === 'new' ? 600 : 500,
            transition: 'all 120ms ease',
          }}
        >
          <Icon name="person_add" />
          Create new
          <Typography variant="caption" sx={{ color: 'var(--fg-3)' }}>
            add a person + this link
          </Typography>
        </Box>
      </Box>

      {mode === 'existing' ? (
        <Box>
          <PersonPicker
            value={selectedId}
            onChange={setSelectedId}
            exclude={[focalPersonId]}
            placeholder="Search by name or year…"
          />
        </Box>
      ) : (
        <Box data-testid="add-relative-new-form" sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
          <Box sx={{ display: 'flex', gap: 1.5 }}>
            <TextField
              label="Given name(s)"
              value={given}
              onChange={(e) => setGiven(e.target.value)}
              placeholder="e.g. Patrick"
              size="small"
              fullWidth
              required
            />
            <TextField
              label="Surname at birth"
              value={surname}
              onChange={(e) => setSurname(e.target.value)}
              placeholder="e.g. Walsh"
              size="small"
              fullWidth
            />
          </Box>
          <Box sx={{ display: 'flex', gap: 1.5 }}>
            <TextField
              label="Birth year"
              value={birthYear}
              onChange={(e) => setBirthYear(e.target.value)}
              placeholder="e.g. 1862 or c. 1860"
              helperText="approximate is fine"
              size="small"
              fullWidth
            />
            <TextField
              label="Death year"
              value={deathYear}
              onChange={(e) => setDeathYear(e.target.value)}
              placeholder="e.g. 1939"
              helperText="leave blank if living"
              size="small"
              fullWidth
            />
          </Box>
          <Box>
            <Typography variant="caption" sx={{ color: 'var(--fg-3)', display: 'block', mb: 0.75 }}>
              Sex as recorded
            </Typography>
            <Box data-testid="add-relative-sex-picker" sx={{ display: 'flex', gap: 0.75 }}>
              {SEX_OPTIONS.map((s) => {
                const isActive = sex === s.id;
                return (
                  <Box
                    key={s.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => setSex(s.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') setSex(s.id);
                    }}
                    data-testid={`add-relative-sex-${s.id}`}
                    data-active={isActive ? 'true' : undefined}
                    aria-pressed={isActive}
                    sx={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 0.5,
                      px: 1.5,
                      py: 0.75,
                      borderRadius: 'var(--radius-sm, 8px)',
                      border: '1px solid var(--border-1)',
                      backgroundColor: isActive ? 'var(--primary-95)' : 'var(--neutral-99)',
                      color: isActive ? 'var(--primary-30)' : 'var(--fg-2)',
                      fontSize: 12,
                      fontWeight: isActive ? 600 : 500,
                      cursor: 'pointer',
                    }}
                  >
                    <Icon name={s.icon} />
                    {s.label}
                  </Box>
                );
              })}
            </Box>
          </Box>
        </Box>
      )}

      {/* Relationship details */}
      <Box
        sx={{
          mt: 1,
          p: 2,
          backgroundColor: 'var(--neutral-99)',
          border: '1px solid var(--border-1)',
          borderRadius: 'var(--radius-md, 12px)',
          display: 'flex',
          flexDirection: 'column',
          gap: 1.5,
        }}
      >
        <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 1 }}>
          <Icon name="link" />
          <Box>
            <Typography variant="body2" sx={{ fontWeight: 600 }}>
              Relationship details
            </Typography>
            <Typography variant="caption" sx={{ color: 'var(--fg-3)' }}>
              Saved with this link only — each direction keeps its own surety + provenance.
            </Typography>
          </Box>
        </Box>

        {/* Review patch (HIGH-AC15): RelationKindPicker locked-to-section.
            Shows when lockedTo allows >1 kind (e.g., Spouses & partners
            section: ['spouse', 'partner']; Extended section: 4 kinds).
            Single-kind locks (Parents/Children/Siblings) hide the picker. */}
        {lockedTo !== undefined && lockedTo.length > 1 && (
          <Box>
            <Typography variant="caption" sx={{ color: 'var(--fg-3)', display: 'block', mb: 0.75 }}>
              Kind of relationship
            </Typography>
            <RelationKindPicker
              value={kind}
              onChange={setKind}
              lockedTo={lockedTo}
            />
          </Box>
        )}

        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
          <Typography variant="caption" sx={{ color: 'var(--fg-2)', minWidth: 100 }}>
            Surety of this link:
          </Typography>
          <SuretyControl surety={surety} onChange={setSurety} />
        </Box>

        <Box>
          <Typography variant="caption" sx={{ color: 'var(--fg-3)', display: 'block', mb: 0.75 }}>
            Active period <Box component="span" sx={{ fontStyle: 'italic' }}>optional</Box>
          </Typography>
          <QualifierEditor value={qualifiers} onChange={setQualifiers} />
        </Box>

        <TextField
          label="Reasoning"
          value={reasoning}
          onChange={(e) => setReasoning(e.target.value)}
          placeholder="Why this link? Any context."
          multiline
          minRows={2}
          size="small"
          fullWidth
          helperText="optional — required when surety differs from cited evidence"
        />

        <AutoMirrorCheckbox
          checked={autoMirror}
          onChange={setAutoMirror}
          otherPersonId={mode === 'existing' ? selectedId : null}
          kind={kind}
        />
      </Box>

      {submitError != null && (
        <Box data-testid="add-relative-submit-error">
          <ProblemDetailsDisplay error={submitError} />
        </Box>
      )}
    </ModalShell>
  );
}
