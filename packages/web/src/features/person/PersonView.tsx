import { Box, Divider, Skeleton, Typography } from '@mui/material';
import { useParams } from 'react-router';
import { usePersonDetail } from './use-person-detail';
import { FactsPanel } from './FactsPanel';
import { BacklinksPanel } from './BacklinksPanel';
import { formatLifespan } from './format-lifespan';
import { ApiError, ERROR_TYPES } from '../../api';
import { ProblemDetailsDisplay } from '../../ui';

export function PersonView() {
  const { id } = useParams<{ id: string }>();
  const { entityQuery, backlinksQuery } = usePersonDetail(id);

  // Top-level error handling: a 404 from the entity query renders a dedicated
  // "Person not found" surface; other errors render the generic Alert.
  if (entityQuery.isError) {
    const err = entityQuery.error;
    const apiErr = err instanceof ApiError ? err : null;
    if (apiErr && apiErr.problem.type === ERROR_TYPES.not_found) {
      return <NotFoundSurface id={id} />;
    }
    return <ProblemDetailsDisplay error={err} />;
  }

  const person = entityQuery.data?.data.frontmatter;
  const lifespan = formatLifespan(person?.conclusions);

  return (
    <Box>
      {entityQuery.isLoading || !person ? (
        <Skeleton variant="text" width="50%" height={56} />
      ) : (
        <>
          <Typography variant="h4" component="h1">
            {person.display_name}
            {lifespan && (
              <Typography component="span" variant="h5" color="text.secondary" sx={{ ml: 1 }}>
                {lifespan}
              </Typography>
            )}
          </Typography>
          <Typography
            component="code"
            variant="caption"
            sx={{ display: 'block', fontFamily: 'monospace', color: 'text.secondary', mt: 0.5 }}
          >
            {person.id}
          </Typography>
        </>
      )}

      <Divider sx={{ my: 3 }} />

      <Box sx={{ display: 'grid', gridTemplateColumns: { md: '2fr 1fr' }, gap: 4 }}>
        <FactsPanel
          conclusions={person?.conclusions}
          isLoading={entityQuery.isLoading}
          personId={id}
        />
        <BacklinksPanel
          backlinks={backlinksQuery.data?.data.backlinks}
          isLoading={backlinksQuery.isLoading}
          error={backlinksQuery.error}
          targetId={id}
          targetType="person"
          targetDisplayName={person?.display_name ?? null}
        />
      </Box>
    </Box>
  );
}

function NotFoundSurface({ id }: { id: string | undefined }) {
  return (
    <Box>
      <Typography variant="h4" component="h1" gutterBottom>
        Person not found
      </Typography>
      <Typography variant="body1" color="text.secondary">
        No Person entity exists for id {id ?? '(missing)'} in the archive.
      </Typography>
    </Box>
  );
}

