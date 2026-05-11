import { RouterProvider } from 'react-router';
import { router } from './router';
import { ErrorBoundary } from './ui';

/**
 * The v0.5 SPA root. Story 2.1 replaced the v0.1 placeholder body with a
 * RouterProvider — AppShell owns chrome, individual route components live
 * under src/routes/. Story 2.4 wrapped in ErrorBoundary so uncaught render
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
