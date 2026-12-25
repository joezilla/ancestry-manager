import type { ReactNode } from 'react';
import { NoAccess } from './NoAccess';
import { useCan, type Capability } from './use-can';

/** Story 27.7 — a whole page that needs a capability (always shown in local mode). */
export function RequireCap({ cap, what, children }: { cap: Capability; what: string; children: ReactNode }) {
  return <>{useCan(cap) ? children : <NoAccess what={what} />}</>;
}
