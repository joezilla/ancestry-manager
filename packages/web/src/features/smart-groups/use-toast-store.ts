import { create } from 'zustand';
import { onUserReset } from '../../auth/session-store';

/**
 * Story 8.2 P6 review patch — minimal global toast bus.
 *
 * Push a message via `useToastStore.getState().push('Saved.')` from anywhere
 * (including from a dialog that's about to navigate away). The AppShell
 * renders a single `&lt;Snackbar&gt;` that reads from this store, so the toast
 * survives across route changes triggered by the mutation's onSuccess.
 *
 * Keeping the API tiny — one message at a time. If the user fires two
 * mutations in quick succession the later message overwrites the earlier;
 * acceptable for the v1.0 use case (one-action-at-a-time UX).
 */
export interface ToastState {
  message: string | null;
  push(message: string): void;
  dismiss(): void;
}

export const useToastStore = create<ToastState>((set) => ({
  message: null,
  push(message) {
    set({ message });
  },
  dismiss() {
    set({ message: null });
  },
}));

// Story 27.7 review patch 7: don't carry a toast across users.
onUserReset(() => useToastStore.getState().dismiss());
