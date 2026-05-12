import { describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { AttachmentEditor } from './AttachmentEditor';
import type { Region } from '../person/types';

const REGION: Region = {
  id: 'REG-01HXREGION00000000000000AB',
  shape: { kind: 'rectangle', x: 0.1, y: 0.1, w: 0.2, h: 0.2 },
  created: '2026-05-12T12:00:00Z',
  created_by: { kind: 'human' },
};

function selectKind(value: 'transcription' | 'claim' | 'note'): void {
  // MUI <Select> v9 uses a button under the hood; opening the listbox is
  // the user-visible flow. Click the button, then click the option from
  // the rendered listbox.
  fireEvent.mouseDown(screen.getByLabelText(/attachment kind/i));
  const optionName = value === 'claim' ? /claim/i : new RegExp(`^${value}$`, 'i');
  fireEvent.click(screen.getByRole('option', { name: optionName }));
}

describe('AttachmentEditor (Story 3.3)', () => {
  it('renders the type picker and transcription fields by default', () => {
    render(<AttachmentEditor region={REGION} open onClose={() => {}} onSave={() => {}} />);
    expect(screen.getByLabelText(/attachment kind/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/verbatim text/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Language \(BCP-47/i)).toBeInTheDocument();
  });

  it('saves a transcription attachment with the trimmed text and optional language', async () => {
    const onSave = vi.fn();
    render(<AttachmentEditor region={REGION} open onClose={() => {}} onSave={onSave} />);
    fireEvent.change(screen.getByLabelText(/verbatim text/i), {
      target: { value: '  Otto Reppot, age 43  ' },
    });
    fireEvent.change(screen.getByLabelText(/Language \(BCP-47/i), {
      target: { value: 'de' },
    });
    fireEvent.click(screen.getByRole('button', { name: /save attachment/i }));

    expect(onSave).toHaveBeenCalledOnce();
    const arg = onSave.mock.calls[0]![0];
    expect(arg.region.attachment).toEqual({
      kind: 'transcription',
      text: 'Otto Reppot, age 43',
      language: 'de',
    });
    expect(arg.claim).toBeUndefined();
  });

  it('emits a NoteAttachment when "Note" type is selected and saved', () => {
    const onSave = vi.fn();
    render(<AttachmentEditor region={REGION} open onClose={() => {}} onSave={onSave} />);
    selectKind('note');
    // The note's multiline TextField is the only textbox visible in the
    // note-kind branch; use role + name from its helperText for the
    // matcher (label "Note" collides with the just-selected option's text).
    fireEvent.change(screen.getByRole('textbox'), {
      target: { value: 'Margin scribble' },
    });
    fireEvent.click(screen.getByRole('button', { name: /save attachment/i }));
    expect(onSave).toHaveBeenCalledOnce();
    expect(onSave.mock.calls[0]![0].region.attachment).toEqual({
      kind: 'note',
      text: 'Margin scribble',
    });
  });

  it('emits a ClaimAttachment + claim payload with a client-minted evidence_id when "Claim" is saved', () => {
    const onSave = vi.fn();
    render(<AttachmentEditor region={REGION} open onClose={() => {}} onSave={onSave} />);
    selectKind('claim');
    fireEvent.change(screen.getByLabelText(/evidence statement/i), {
      target: { value: 'born Cologne' },
    });
    fireEvent.click(screen.getByRole('button', { name: /save attachment/i }));

    expect(onSave).toHaveBeenCalledOnce();
    const arg = onSave.mock.calls[0]![0];
    expect(arg.region.attachment.kind).toBe('claim');
    expect(arg.region.attachment.evidence_id).toMatch(/^EV-[0-9A-HJKMNP-TV-Z]{26}$/);
    expect(arg.claim.evidence_id).toBe(arg.region.attachment.evidence_id);
    expect(arg.claim.statement).toBe('born Cologne');
    expect(arg.claim.surety).toBe('medium');
  });

  it('refuses to save empty text (transcription)', () => {
    const onSave = vi.fn();
    render(<AttachmentEditor region={REGION} open onClose={() => {}} onSave={onSave} />);
    fireEvent.click(screen.getByRole('button', { name: /save attachment/i }));
    expect(onSave).not.toHaveBeenCalled();
  });

  it('saves with Cmd/Ctrl+Enter', () => {
    const onSave = vi.fn();
    render(<AttachmentEditor region={REGION} open onClose={() => {}} onSave={onSave} />);
    const textarea = screen.getByLabelText(/verbatim text/i);
    fireEvent.change(textarea, { target: { value: 'short text' } });
    fireEvent.keyDown(textarea, { key: 'Enter', metaKey: true });
    expect(onSave).toHaveBeenCalledOnce();
  });

  it('skips save when an IME composition is in flight', () => {
    const onSave = vi.fn();
    render(<AttachmentEditor region={REGION} open onClose={() => {}} onSave={onSave} />);
    const textarea = screen.getByLabelText(/verbatim text/i);
    fireEvent.change(textarea, { target: { value: 'partial' } });
    const evt = new KeyboardEvent('keydown', {
      key: 'Enter',
      metaKey: true,
      bubbles: true,
      cancelable: true,
    });
    Object.defineProperty(evt, 'isComposing', { value: true });
    textarea.dispatchEvent(evt);
    expect(onSave).not.toHaveBeenCalled();
  });

  it('closes on Escape', () => {
    const onClose = vi.fn();
    render(<AttachmentEditor region={REGION} open onClose={onClose} onSave={() => {}} />);
    const textarea = screen.getByLabelText(/verbatim text/i);
    fireEvent.keyDown(textarea, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledOnce();
  });
});
