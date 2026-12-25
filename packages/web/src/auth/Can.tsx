import type { ReactNode } from 'react';
import { useCan, type Capability } from './use-can';

/**
 * Story 27.7 — render children only when the signed-in role holds `cap`
 * (always in local mode). Hides controls; the server still enforces.
 */
export function Can({ cap, children, otherwise = null }: { cap: Capability; children: ReactNode; otherwise?: ReactNode }) {
  return <>{useCan(cap) ? children : otherwise}</>;
}
