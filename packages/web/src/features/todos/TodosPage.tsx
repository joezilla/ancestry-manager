import { Box } from '@mui/material';
import { TodoList } from './TodoList';

/** Every research to-do across the archive. */
export function TodosPage() {
  return (
    <Box sx={{ maxWidth: 960 }}>
      <TodoList heading="Research to-dos" />
    </Box>
  );
}
