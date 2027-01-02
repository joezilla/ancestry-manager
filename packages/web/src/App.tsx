import { RouterProvider } from 'react-router';
import { router } from './router';
import { ErrorBoundary } from './ui';

/**
 * The SPA root: a
 * RouterProvider — AppShell owns chrome, individual route components live
 * under src/routes/. Wrapped in ErrorBoundary so uncaught render
 * errors anywhere in the route tree surface a polished fallback instead of
 * a white screen.
 */
export default function App() {
  return (
    <ErrorBoundary>
      <RouterProvider router={router} />
    </ErrorBoundary>
  );
}
