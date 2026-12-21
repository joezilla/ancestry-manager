import { Box } from '@mui/material';
import { TodoList } from './TodoList';

/** Story 22.1 — every research to-do across the archive. */
export function TodosPage() {
  return (
    <Box sx={{ maxWidth: 960 }}>
      <TodoList heading="Research to-dos" />
    </Box>
  );
}
