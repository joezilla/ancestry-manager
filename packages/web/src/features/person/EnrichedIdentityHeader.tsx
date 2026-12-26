import { PersonRecordPill } from '../quality/PersonRecordPill';
import { PersonTagsEditor } from './PersonTagsEditor';
import { useState } from 'react';
import { Link as RouterLink, useInRouterContext } from 'react-router';
import { Avatar, Box, Button, IconButton, Skeleton, Tooltip, Typography } from '@mui/material';
import { useLineagePath } from './use-lineage-path';
import { extractYear } from './extract-year';
import { computeAge, lifeStatus } from './compute-age';
import {
  BORN_FACTS,
  DIED_FACTS,
  pickPreferredAcrossFacts,
} from './conclusion-helpers';
import { attachmentFileUrl } from '../../api/entities';

/** Mirrors the server's `SAFE_BASENAME` for legacy filename portraits (`tree/derive.ts`). */
const SAFE_PORTRAIT_BASENAME = /^[A-Za-z0-9._-]+\.[A-Za-z0-9]+$/;
import { formatPreciseDate, Icon, PlacePill } from '../../ui';
import type { Conclusion, DateValue, PersonFrontmatter } from './types';
import { PhotoUploadModal } from './modals';
import { Can } from '../../auth/Can';

/**
 * Story 12.1 — Identity header for the Person page.
 *
 * Layout (per design/design_handoff_rootline_person_profile/profile-v2.html):
 *   ┌─ portrait (140×140 circular, initials placeholder) ── name + kicker + vitals ──┐
 *   └────── camera-icon overlap (disabled until 12.7) ──────── share/print/more ─ Edit ─┘
 *
 * Photo upload (camera-icon overlap) is rendered as a disabled MUI IconButton
 * with a tooltip. Story 12.7 wires the modal.
 */

interface EnrichedIdentityHeaderProps {
  person: PersonFrontmatter | undefined;
  isLoading: boolean;
  onEditProfile: () => void;
  // Story 12.1 P-AC2 (review): documented in AC2 as the photo-upload
  // callback. Camera-icon overlap is currently disabled; Story 12.7
  // wires the modal and starts passing this prop. Optional and unused
  // in 12.1.
  onOpenPhotoUpload?: undefined;
}

// Story 12.2 (review): pickPreferred consolidated to conclusion-helpers.

function asDateValue(value: Conclusion['value']): DateValue | null {
  if (!value || typeof value !== 'object') return null;
  if ('precision' in value) return value as DateValue;
  // Story 12.1 P-DATA1 (post-review): GEDCOM-imported `{date, place_ref,
  // place_text}` shape — synthesize an `exact` DateValue from the date
  // string so downstream `formatPreciseDate` and `computeAge` work.
  const v = value as Record<string, unknown>;
  if (typeof v['date'] === 'string') {
    return {
      precision: 'exact',
      value: v['date'] as string,
      surety: 'medium',
    };
  }
  return null;
}

// Story 12.2: BORN_FACTS / DIED_FACTS / pickPreferredAcrossFacts now
// imported from conclusion-helpers (was inlined in 12.1 P-DATA2).

function readPlaceRef(value: Conclusion['value']): string | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const v = value as Record<string, unknown>;
  const ref = v['place_ref'];
  return typeof ref === 'string' ? ref : undefined;
}

/**
 * Initials from a display name: first letter of first and (when present) last token.
 */
function initials(displayName: string | undefined | null): string {
  if (!displayName) return '?';
  const parts = displayName.trim().split(/\s+/);
  if (parts.length === 0 || parts[0]!.length === 0) return '?';
  const first = parts[0]![0]!.toUpperCase();
  if (parts.length === 1) return first;
  const last = parts[parts.length - 1]![0]!.toUpperCase();
  return `${first}${last}`;
}

/**
 * Split a display name into "given" and "surname" so we can italicize the
 * surname per the design (`<em style="color: var(--primary-30)">`).
 *
 * Story 12.1 P4 (review): handles two canonical forms:
 *   "First [Middle…] Last"           → surname = last whitespace token
 *   "Last, First [Middle…] [Suffix]" → surname = text left of first comma
 *
 * The comma form is the conventional genealogy presentation and the
 * format used in test fixtures + likely in real archive data. The prior
 * impl whitespace-split "Reppot, Otto" into given="Reppot," surname="Otto",
 * italicizing the wrong word.
 */
export function splitName(displayName: string): { given: string; surname: string | null } {
  const trimmed = displayName.trim();
  const commaIdx = trimmed.indexOf(',');
  if (commaIdx > 0) {
    const surname = trimmed.slice(0, commaIdx).trim();
    const given = trimmed.slice(commaIdx + 1).trim();
    return { given, surname: surname.length > 0 ? surname : null };
  }
  const parts = trimmed.split(/\s+/);
  if (parts.length <= 1) return { given: trimmed, surname: null };
  return { given: parts.slice(0, -1).join(' '), surname: parts[parts.length - 1]! };
}

/**
 * Find a maiden-name Conclusion (for the `(née …)` annotation).
 *
 * Story 12.1 P12 (review): only matches the structured `{form: 'maiden',
 * name}` object form. The prior string-regex fallback (`(née …)` anywhere
 * in the string) had no length cap and treated arbitrary parenthesized
 * text as a maiden name, which was a layout/safety risk on user-controlled
 * inputs. AI-peer writes already use the structured form; legacy
 * free-form strings (rare) lose the (née …) annotation, which is a fair
 * tradeoff for the safety/correctness gain.
 */
function findMaidenName(conclusions: Conclusion[] | undefined): string | null {
  if (!conclusions) return null;
  for (const c of conclusions) {
    if (c.fact !== 'name') continue;
    if (typeof c.value === 'object' && c.value !== null && !('precision' in c.value)) {
      const v = c.value as Record<string, unknown>;
      if (v.form === 'maiden' && typeof v.name === 'string' && v.name.length > 0) {
        return v.name;
      }
    }
  }
  return null;
}

export function EnrichedIdentityHeader({
  person,
  isLoading,
  onEditProfile,
}: EnrichedIdentityHeaderProps) {
  const focalId = person?.id;
  const { label: kickerLabel } = useLineagePath(focalId);
  // Story 12.7 — PhotoUploadModal trigger.
  const [photoOpen, setPhotoOpen] = useState(false);

  if (isLoading || !person) {
    return (
      <Box sx={{ display: 'flex', gap: 4, alignItems: 'center', mb: 4 }}>
        <Skeleton variant="circular" width={140} height={140} />
        <Box sx={{ flex: 1 }}>
          <Skeleton variant="text" width="50%" height={56} />
          <Skeleton variant="text" width="30%" height={24} />
        </Box>
      </Box>
    );
  }

  const { display_name, conclusions } = person;
  const { given, surname } = splitName(display_name);
  const maiden = findMaidenName(conclusions);
  // Story 12.7 portrait-fix — render the uploaded portrait when set.
  // `portrait_attachment_id` is stored as a basename only; prefix with
  // `attachments/img/` to form the path the /api/attachment endpoint
  // expects. MUI Avatar auto-falls-back to the initials child when src
  // is undefined OR fails to load.
  // Story 26.4b — same precedence as the tree (server `tree/derive.ts`): the
  // legacy filename portrait (by path), else the first gallery entry with role
  // `portrait` (by id: works for blob records, which have no path).
  // Same filename rule as the server (`tree/derive.ts` SAFE_BASENAME): a name
  // it rejects is skipped there, so it is skipped here too.
  const legacyPortrait =
    typeof person.portrait_attachment_id === 'string' && SAFE_PORTRAIT_BASENAME.test(person.portrait_attachment_id)
      ? `attachments/img/${person.portrait_attachment_id}`
      : undefined;
  const portraitUrl =
    attachmentFileUrl(
      legacyPortrait
        ? { legacy_path: legacyPortrait }
        : { attachment_id: person.attachments?.find((a) => a.role === 'portrait')?.attachment_id },
    ) ?? undefined;

  // Story 12.1 P-DATA2 (post-review): accept both schema-doc convention
  // ('born'/'died') and GEDCOM-importer convention ('birth'/'death').
  const bornC = pickPreferredAcrossFacts(conclusions, BORN_FACTS);
  const diedC = pickPreferredAcrossFacts(conclusions, DIED_FACTS);
  const bornDV = bornC ? asDateValue(bornC.value) : null;
  const diedDV = diedC ? asDateValue(diedC.value) : null;
  const bornYear = bornC ? extractYear(bornC.value) : null;
  const diedYear = diedC ? extractYear(diedC.value) : null;
  // Story 12.1 P2 (review): use shared full-Date computeAge — was off by
  // one year for ~half of all real birthdays under prior year-only impl.
  const age = computeAge(bornDV, diedDV);
  const status = lifeStatus({ bornDV, diedDV, hasDeathRecord: !!diedC, living: (person as { living?: boolean }).living });

  // Place reference can live in either:
  //   - qualifiers.place_id (DateValue/structured shape)
  //   - value.place_ref (GEDCOM-imported {date, place_ref, place_text} shape)
  // Story 12.1 P-DATA3 (post-review): read both and prefer qualifiers.
  // Story 12.1 P-LOW4 (review): typeof guard prevents `[object Object]`
  // from leaking into PlacePill's `to=/places/...`.
  const bornPlaceQ = (bornC?.qualifiers as Record<string, unknown> | undefined)?.['place_id'];
  const bornPlaceId =
    (typeof bornPlaceQ === 'string' ? bornPlaceQ : undefined) ??
    (bornC ? readPlaceRef(bornC.value) : undefined);
  const diedPlaceQ = (diedC?.qualifiers as Record<string, unknown> | undefined)?.['place_id'];
  const diedPlaceId =
    (typeof diedPlaceQ === 'string' ? diedPlaceQ : undefined) ??
    (diedC ? readPlaceRef(diedC.value) : undefined);

  return (
    <Box
      component="header"
      data-testid="enriched-identity-header"
      sx={{
        display: 'flex',
        gap: 4,
        alignItems: 'flex-start',
        mb: 4,
        py: 3,
        px: 0,
      }}
    >
      <Box sx={{ position: 'relative', flexShrink: 0 }}>
        <Avatar
          {...(portraitUrl !== undefined ? { src: portraitUrl, alt: display_name } : {})}
          data-testid="identity-header-portrait"
          sx={{
            width: 140,
            height: 140,
            backgroundColor: 'var(--primary-95)',
            color: 'var(--primary-30)',
            fontSize: 56,
            fontFamily: 'var(--font-display)',
            border: '4px solid var(--neutral-100)',
            boxShadow: 'var(--elev-3)',
          }}
        >
          {initials(display_name)}
        </Avatar>
        <Can cap="write">
          <Tooltip title="Upload portrait photo" placement="bottom">
            <IconButton
              onClick={() => setPhotoOpen(true)}
              data-testid="identity-header-photo-trigger"
              aria-label="Upload portrait photo"
              sx={{
                position: 'absolute',
                bottom: 4,
                right: 4,
                backgroundColor: 'var(--neutral-100)',
                boxShadow: 'var(--elev-2)',
                width: 36,
                height: 36,
                '&:hover': { backgroundColor: 'var(--neutral-94)' },
              }}
            >
              <Icon name="photo_camera" />
            </IconButton>
          </Tooltip>
        </Can>
      </Box>

      <Box sx={{ flex: 1, minWidth: 0 }}>
        {kickerLabel && (
          <Typography
            variant="overline"
            component="div"
            data-testid="lineage-kicker"
            sx={{ color: 'var(--fg-3)', mb: 0.5 }}
          >
            {kickerLabel}
          </Typography>
        )}
        <Typography
          variant="h1"
          component="h1"
          sx={{
            fontFamily: 'var(--font-display)',
            fontSize: 'var(--text-display-lg)',
            lineHeight: 1.05,
            letterSpacing: '-0.02em',
            color: 'var(--fg-1)',
            display: 'flex',
            alignItems: 'baseline',
            flexWrap: 'wrap',
            gap: 1.5,
          }}
        >
          <span>{given}</span>
          {surname && (
            <Box
              component="em"
              sx={{ color: 'var(--primary-30)', fontStyle: 'italic' }}
            >
              {surname}
            </Box>
          )}
        </Typography>
        {/* Story 12.1 P-AC2 (review): per AC2, maiden-name + favorite
            star sit BELOW the name on their own line, not nested inside
            the h1 (the prior layout) and not in the right-side action
            cluster (where the star previously lived). */}
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mt: 0.5 }}>
            {maiden && (
              <Typography
                component="span"
                sx={{
                  fontFamily: 'var(--font-sans)',
                  fontSize: 'var(--text-title)',
                  color: 'var(--fg-3)',
                }}
              >
                (née {maiden})
              </Typography>
            )}
            <Tooltip title="Favorite (coming soon)" placement="bottom">
              <span>
                <IconButton aria-label="Favorite this person" disabled size="small">
                  <Icon name="star" />
                </IconButton>
              </span>
            </Tooltip>
          </Box>

        <Box
          data-testid="vitals-strip"
          sx={{
            display: 'flex',
            gap: 1.5,
            alignItems: 'center',
            mt: 1.5,
            color: 'var(--fg-2)',
            flexWrap: 'wrap',
          }}
        >
          {bornDV && (
            <>
              <Typography variant="overline" sx={{ color: 'var(--fg-3)' }}>
                Born
              </Typography>
              <Typography
                component="span"
                sx={{ fontFamily: 'var(--font-mono)', fontSize: 'var(--text-body-sm)' }}
              >
                {formatPreciseDate(bornDV)}
              </Typography>
              {bornPlaceId && <PlacePill placeId={bornPlaceId} year={bornYear ?? undefined} />}
            </>
          )}
          {diedDV && (
            <>
              <Box component="span" sx={{ color: 'var(--fg-4)', mx: 0.5 }}>
                ·
              </Box>
              <Typography variant="overline" sx={{ color: 'var(--fg-3)' }}>
                Died
              </Typography>
              <Typography
                component="span"
                sx={{ fontFamily: 'var(--font-mono)', fontSize: 'var(--text-body-sm)' }}
              >
                {formatPreciseDate(diedDV)}
              </Typography>
              {diedPlaceId && <PlacePill placeId={diedPlaceId} year={diedYear ?? undefined} />}
              {age !== null && (
                <Typography component="span" sx={{ color: 'var(--fg-2)' }}>
                  · age {age}
                </Typography>
              )}
            </>
          )}
          {status.kind === 'living' && (
            <>
              <Box component="span" sx={{ color: 'var(--fg-4)', mx: 0.5 }}>
                ·
              </Box>
              <Typography variant="overline" sx={{ color: 'var(--primary-40)' }} data-testid="vitals-living">
                Living
              </Typography>
              <Typography component="span" sx={{ color: 'var(--fg-2)' }}>
                age {status.age}
              </Typography>
            </>
          )}
        </Box>
      </Box>

      <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', flexShrink: 0 }}>
        {/* Tag pill: shows the count and opens the tag editor (was display-only). */}
        {/* Epic 23 — record quality light; opens the Overview card. */}
        <PersonRecordPill personId={person.id} />
        <PersonTagsEditor personId={person.id} tags={person.tags ?? []} />
        <Tooltip title="Share (coming soon)" placement="bottom">
          <span>
            <IconButton aria-label="Share" disabled>
              <Icon name="share" />
            </IconButton>
          </span>
        </Tooltip>
        <Tooltip title="Print (coming soon)" placement="bottom">
          <span>
            <IconButton aria-label="Print" disabled>
              <Icon name="print" />
            </IconButton>
          </span>
        </Tooltip>
        <Tooltip title="More actions (coming soon)" placement="bottom">
          <span>
            <IconButton aria-label="More actions" disabled>
              <Icon name="more_vert" />
            </IconButton>
          </span>
        </Tooltip>
        <ViewInTreeButton personId={person.id} />
        <Can cap="write">
          <Button
            variant="contained"
            color="primary"
            onClick={onEditProfile}
            startIcon={<Icon name="edit" />}
          >
            Edit profile
          </Button>
        </Can>
      </Box>

      {focalId !== undefined && (
        <PhotoUploadModal
          open={photoOpen}
          onClose={() => setPhotoOpen(false)}
          focalPersonId={focalId}
          focalPersonName={display_name}
        />
      )}
    </Box>
  );
}

/** Opens the family tree centred on this person. */
function ViewInTreeButton({ personId }: { personId: string }) {
  const inRouter = useInRouterContext();
  const to = `/tree/${encodeURIComponent(personId)}`;
  const common = { variant: 'outlined' as const, startIcon: <Icon name="account_tree" />, 'data-testid': 'person-view-in-tree' };
  return inRouter ? (
    <Button {...common} component={RouterLink} to={to}>
      View in tree
    </Button>
  ) : (
    <Button {...common} href={to}>
      View in tree
    </Button>
  );
}
