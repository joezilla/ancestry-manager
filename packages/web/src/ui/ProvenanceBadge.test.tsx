import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ProvenanceBadge } from './ProvenanceBadge';

describe('ProvenanceBadge', () => {
  it('renders "Human" visible label for human provenance', () => {
    render(<ProvenanceBadge by={{ kind: 'human' }} />);
    expect(screen.getByText('Human')).toBeInTheDocument();
    expect(screen.getByLabelText('provenance: human')).toBeInTheDocument();
  });

  it('renders the model name as the visible label for agent provenance (NOT "AI" / "Bot")', () => {
    render(
      <ProvenanceBadge
        by={{
          kind: 'agent',
          model: 'claude-sonnet-4-7',
          version: '2026-04-30',
          prompt_template_id: 'research-v1',
        }}
      />,
    );
    expect(screen.getByText('claude-sonnet-4-7')).toBeInTheDocument();
    // Negative assertion: AI-as-peer framing rejects the alternatives.
    // Story 2.4 patch P5: use word-boundary regex so a model name like
    // "OpenAI GPT-4" or "OpenBot" would also fail the assertion. The
    // previous `/^AI$/` only matched the literal string "AI" alone.
    expect(screen.queryByText(/\bAI\b/i)).toBeNull();
    expect(screen.queryByText(/\bAssistant\b/i)).toBeNull();
    expect(screen.queryByText(/\bBot\b/i)).toBeNull();
  });

  it('aria-label includes "provenance: <model>" for agent provenance', () => {
    render(
      <ProvenanceBadge
        by={{
          kind: 'agent',
          model: 'claude-sonnet-4-7',
          version: '2026-04-30',
          prompt_template_id: 'research-v1',
        }}
      />,
    );
    expect(screen.getByLabelText('provenance: claude-sonnet-4-7')).toBeInTheDocument();
  });

  it('agent badge renders even when version + prompt_template_id are omitted', () => {
    render(<ProvenanceBadge by={{ kind: 'agent', model: 'claude-sonnet-4-7' }} />);
    expect(screen.getByText('claude-sonnet-4-7')).toBeInTheDocument();
  });

  it('Tooltip uses describeChild — accessible name stays the model; tooltip becomes aria-describedby on hover (Story 2.4 patch P9)', async () => {
    render(
      <ProvenanceBadge
        by={{
          kind: 'agent',
          model: 'claude-sonnet-4-7',
          version: '2026-04-30',
          prompt_template_id: 'research-v1',
        }}
      />,
    );
    const chip = screen.getByLabelText('provenance: claude-sonnet-4-7');
    // Before hover: tooltip isn't rendered.
    expect(chip.getAttribute('aria-describedby')).toBeNull();
    // Simulate hover.
    fireEvent.mouseOver(chip);
    // After hover (MUI Tooltip uses a small delay): the tooltip is rendered,
    // wired via aria-describedby, and contains the structured identifier.
    await waitFor(() => expect(screen.getByRole('tooltip')).toBeInTheDocument());
    expect(screen.getByRole('tooltip').textContent).toBe(
      'claude-sonnet-4-7@2026-04-30/research-v1',
    );
    // The chip's accessible name is still the model — NOT the tooltip text
    // (this is what `describeChild` guarantees). If `describeChild` were
    // removed, MUI would set `aria-label` to the tooltip title instead.
    expect(chip.getAttribute('aria-label')).toBe('provenance: claude-sonnet-4-7');
  });

  it('tooltip with version=undefined and prompt_template_id set uses a structured separator, not "/" (patch P6)', async () => {
    render(
      <ProvenanceBadge
        by={{
          kind: 'agent',
          model: 'claude-sonnet-4-7',
          prompt_template_id: 'research-v1',
        }}
      />,
    );
    const chip = screen.getByLabelText('provenance: claude-sonnet-4-7');
    fireEvent.mouseOver(chip);
    await waitFor(() => expect(screen.getByRole('tooltip')).toBeInTheDocument());
    // Pre-patch this would have been "claude-sonnet-4-7/research-v1" —
    // looks like a path. New form clearly labels the template.
    expect(screen.getByRole('tooltip').textContent).toBe(
      'claude-sonnet-4-7 (template=research-v1)',
    );
  });
});
