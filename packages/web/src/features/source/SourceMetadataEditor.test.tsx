import { describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { SourceMetadataEditor } from './SourceMetadataEditor';
import type { SourceFrontmatter } from '../person/types';

const SOURCE: SourceFrontmatter = {
  id: 'S-01HXSOURCE00000000000000AB',
  type: 'source',
  schema_version: 1,
  title: 'Original title',
  source_type: 'newspaper',
  author: 'Kölnische Zeitung',
  repository: 'City archive',
  external_image_url: '',
  tags: ['trip-2026-04'],
  visibility: 'private',
  retained_without_transcription: false,
  created: '2026-05-01T00:00:00Z',
  updated: '2026-05-01T00:00:00Z',
  created_by_kind: 'human',
  created_by_agent: null,
};

describe('SourceMetadataEditor (Story 3.4)', () => {
  it('renders all editable fields with the source values', () => {
    render(
      <SourceMetadataEditor source={SOURCE} onCancel={() => {}} onSave={() => {}} />,
    );
    expect((screen.getByLabelText(/^Title$/i) as HTMLInputElement).value).toBe('Original title');
    expect((screen.getByLabelText(/^Source type$/i) as HTMLInputElement).value).toBe('newspaper');
    expect((screen.getByLabelText(/^Author$/i) as HTMLInputElement).value).toBe('Kölnische Zeitung');
    expect((screen.getByLabelText(/^Repository$/i) as HTMLInputElement).value).toBe('City archive');
  });

  it('emits a patch containing only the changed fields on save', async () => {
    const onSave = vi.fn();
    render(
      <SourceMetadataEditor source={SOURCE} onCancel={() => {}} onSave={onSave} />,
    );
    fireEvent.change(screen.getByLabelText(/^Title$/i), {
      target: { value: 'Cologne parish register, p. 7' },
    });
    fireEvent.click(screen.getByRole('button', { name: /save metadata/i }));
    expect(onSave).toHaveBeenCalledOnce();
    expect(onSave.mock.calls[0]![0]).toEqual({ title: 'Cologne parish register, p. 7' });
  });

  it('refuses to submit when only untouched fields are present (calls onCancel)', () => {
    const onSave = vi.fn();
    const onCancel = vi.fn();
    render(
      <SourceMetadataEditor source={SOURCE} onCancel={onCancel} onSave={onSave} />,
    );
    fireEvent.click(screen.getByRole('button', { name: /save metadata/i }));
    expect(onSave).not.toHaveBeenCalled();
    expect(onCancel).toHaveBeenCalledOnce();
  });

  it('toggles retained_without_transcription via the switch', () => {
    const onSave = vi.fn();
    render(
      <SourceMetadataEditor source={SOURCE} onCancel={() => {}} onSave={onSave} />,
    );
    fireEvent.click(screen.getByLabelText(/retain without transcription/i));
    fireEvent.click(screen.getByRole('button', { name: /save metadata/i }));
    expect(onSave).toHaveBeenCalledOnce();
    expect(onSave.mock.calls[0]![0]).toEqual({ retained_without_transcription: true });
  });

  it('renders the existing tags as chips in the Autocomplete', () => {
    render(
      <SourceMetadataEditor
        source={{ ...SOURCE, tags: ['trip-2026-04', 'parish-register'] }}
        onCancel={() => {}}
        onSave={() => {}}
      />,
    );
    // MUI Autocomplete renders each tag value as a Chip with the tag text.
    // We assert their presence; chip-deletion interaction has flaky support
    // under jsdom across MUI versions and isn't worth coupling the test to.
    expect(screen.getByText('trip-2026-04')).toBeInTheDocument();
    expect(screen.getByText('parish-register')).toBeInTheDocument();
  });

  it('saves on Cmd/Ctrl+Enter', () => {
    const onSave = vi.fn();
    render(
      <SourceMetadataEditor source={SOURCE} onCancel={() => {}} onSave={onSave} />,
    );
    const titleInput = screen.getByLabelText(/^Title$/i);
    fireEvent.change(titleInput, { target: { value: 'Updated' } });
    fireEvent.keyDown(titleInput, { key: 'Enter', metaKey: true });
    expect(onSave).toHaveBeenCalledOnce();
  });

  it('skips save during IME composition', () => {
    const onSave = vi.fn();
    render(
      <SourceMetadataEditor source={SOURCE} onCancel={() => {}} onSave={onSave} />,
    );
    const titleInput = screen.getByLabelText(/^Title$/i);
    fireEvent.change(titleInput, { target: { value: 'Updated' } });
    const evt = new KeyboardEvent('keydown', {
      key: 'Enter',
      metaKey: true,
      bubbles: true,
      cancelable: true,
    });
    Object.defineProperty(evt, 'isComposing', { value: true });
    titleInput.dispatchEvent(evt);
    expect(onSave).not.toHaveBeenCalled();
  });

  it('renders the visibility radio group with the source value selected', () => {
    render(
      <SourceMetadataEditor source={SOURCE} onCancel={() => {}} onSave={() => {}} />,
    );
    const radio = screen.getByLabelText('private') as HTMLInputElement;
    expect(radio.checked).toBe(true);
  });
});
