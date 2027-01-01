import type { ReactNode } from 'react';
import { ConfirmDialog } from './ConfirmDialog';

/** Ask before deleting; shows the error if the delete fails and stays open. */
export function ConfirmDeleteDialog({
  title,
  children,
  confirmLabel = 'Delete',
  onClose,
  onConfirm,
}: {
  title: string;
  children: ReactNode;
  confirmLabel?: string;
  onClose: () => void;
  onConfirm: () => Promise<void>;
}) {
  return (
    <ConfirmDialog title={title} childrenAs="text" confirmLabel={confirmLabel} confirmColor="error" confirmTestId="confirm-delete" titleId="confirm-delete-title" maxWidth="xs" errorFallback="Could not delete" onClose={onClose} onConfirm={() => onConfirm()}>
      {children}
    </ConfirmDialog>
  );
}
