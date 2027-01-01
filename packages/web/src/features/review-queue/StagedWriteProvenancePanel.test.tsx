import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { StagedWriteProvenancePanel, editedBy } from './StagedWriteProvenancePanel';
import type { StagedWriteDetailDto } from '../../api/entities';

function baseDetail(overrides: Partial<StagedWriteDetailDto> = {}): StagedWriteDetailDto {
  return {
    request_id: '01HXSTAGED0000000000000000',
    batch_id: 'batch-test-2026',
    status: 'proposed',
    proposed_by: {
      kind: 'agent',
      model: 'claude-sonnet-4-7',
      version: '2026-04-30',
      prompt_template_id: 'research-v1',
    },
    proposed_at: '2026-05-13T12:00:00.000Z',
    target_entity: null,
    operation: 'create_source',
    payload: { title: 'x' },
    human_decision: null,
    human_reasoning: null,
    updated: '2026-05-13T12:00:00.000Z',
    updated_by: {
      kind: 'agent',
      model: 'claude-sonnet-4-7',
      version: '2026-04-30',
      prompt_template_id: 'research-v1',
    },
    body: '',
    file_path: 'staging/batch-test-2026/01HXSTAGED0000000000000000.md',
    ...overrides,
  };
}

function renderPanel(detail: StagedWriteDetailDto) {
  return render(
    <MemoryRouter>
      <StagedWriteProvenancePanel detail={detail} />
    </MemoryRouter>,
  );
}

describe('StagedWriteProvenancePanel', () => {
  it('renders all six AC3 elements: provenance, batch chip, time, operation, target, status', () => {
    const personId = 'P-01HX5K3J9P0E2VKQ8M2NWNZA0X';
    renderPanel(baseDetail({ operation: 'update_conclusion', target_entity: personId }));

    // 1. ProvenanceBadge — model name visible.
    expect(screen.getByText('claude-sonnet-4-7')).toBeInTheDocument();
    // 2. Batch chip — clickable RouterLink with the batch id.
    // Rootline 2.0: the batch chip reads "Same batch"; its ID sits behind the tag icon.
    expect(screen.getByText('Same batch')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Copy ID batch-test-2026' })).toBeInTheDocument();
    // 3. Time — accessible <time> element.
    expect(screen.getByLabelText(/proposed at 2026-05-13T12:00:00\.000Z/)).toBeInTheDocument();
    // 4. Operation chip.
    expect(screen.getByText('update_conclusion')).toBeInTheDocument();
    // 5. Target entity — EntityLink.
    expect(screen.getByRole('link', { name: /Unknown person|…/ })).toHaveAttribute('href', `/people/${personId}`);
    expect(screen.getByRole('button', { name: `Copy ID ${personId}` })).toBeInTheDocument();
    // 6. Status chip.
    expect(screen.getByText('proposed')).toBeInTheDocument();
  });

  it('renders "(new entity)" for create_* ops with target_entity null', () => {
    renderPanel(baseDetail({ operation: 'create_source', target_entity: null }));
    expect(screen.getByText('(new entity)')).toBeInTheDocument();
  });

  it('the batch chip links to /review-queue?batch_id=<id>', () => {
    renderPanel(baseDetail({ batch_id: 'batch-2026-09-15-abc' }));
    const chip = screen.getByLabelText(/open review queue filtered to batch/);
    expect(chip.tagName.toLowerCase()).toBe('a');
    expect(chip).toHaveAttribute('href', '/review-queue?batch_id=batch-2026-09-15-abc');
  });

  it('renders the terminal-state Alert with human_decision + reasoning when status === "approved"', () => {
    renderPanel(
      baseDetail({
        status: 'approved',
        human_decision: 'approve',
        human_reasoning: 'verified against the obituary',
        updated: '2026-05-13T13:30:00.000Z',
        updated_by: { kind: 'human' },
      }),
    );
    expect(screen.getByText(/Human decision:/)).toBeInTheDocument();
    expect(screen.getByText(/approve$/)).toBeInTheDocument();
    expect(screen.getByText(/verified against the obituary/)).toBeInTheDocument();
  });

  it('renders the terminal-state Alert with severity "warning" when status === "rejected"', () => {
    renderPanel(
      baseDetail({
        status: 'rejected',
        human_decision: 'reject',
        human_reasoning: 'this contradicts the gravestone',
        updated_by: { kind: 'human' },
      }),
    );
    expect(screen.getByText(/Human decision:/)).toBeInTheDocument();
    expect(screen.getByText(/reject$/)).toBeInTheDocument();
    // Assert severity via the `data-severity` attribute the component sets
    // explicitly — decoupled from MUI's internal class names.
    const alert = screen.getByRole('alert');
    expect(alert).toHaveAttribute('data-severity', 'warning');
  });

  it('does NOT render the terminal-state Alert when status === "proposed"', () => {
    renderPanel(baseDetail({ status: 'proposed' }));
    expect(screen.queryByText(/Human decision:/)).not.toBeInTheDocument();
  });
});

/** Story 35.9 (deferred from 35.7) — an open proposal edited before the decision says so. */
describe('edited marker', () => {
  it('is absent for an unedited proposal', () => {
    renderPanel(baseDetail());
    expect(screen.queryByTestId('staged-write-edited')).toBeNull();
  });

  it('says who edited an open proposal and when', () => {
    renderPanel(baseDetail({ updated: '2026-05-13T12:30:00.000Z', updated_by: { kind: 'human', user: 'anna' } }));
    expect(screen.getByTestId('staged-write-edited')).toHaveTextContent('Edited by anna,');
  });

  it('is absent for a decided proposal (the decision line says Updated)', () => {
    renderPanel(baseDetail({ status: 'approved', human_decision: 'approve', updated: '2026-05-13T12:30:00.000Z', updated_by: { kind: 'human', user: 'anna' } }));
    expect(screen.queryByTestId('staged-write-edited')).toBeNull();
  });
});

describe('editedBy', () => {
  const d = (updated: string, updated_by: StagedWriteDetailDto['updated_by']) => ({ status: 'proposed' as const, proposed_at: '2026-05-13T12:00:00.000Z', updated, updated_by });
  it('you, a username, an agent; null when never edited', () => {
    expect(editedBy(d('2026-05-13T12:00:00.000Z', { kind: 'human' }), null)).toBeNull();
    expect(editedBy(d('2026-05-13T12:00:00Z', { kind: 'human' }), null)).toBeNull();
    expect(editedBy(d('2026-05-13T13:00:00.000Z', { kind: 'human' }), null)).toBe('you');
    expect(editedBy(d('2026-05-13T13:00:00.000Z', { kind: 'human', user: 'anna' }), 'anna')).toBe('you');
    expect(editedBy(d('2026-05-13T13:00:00.000Z', { kind: 'human', user: 'owner' }), null)).toBe('you');
    expect(editedBy(d('2026-05-13T13:00:00.000Z', { kind: 'human', user: 'karl' }), 'anna')).toBe('karl');
    expect(editedBy(d('2026-05-13T13:00:00.000Z', { kind: 'agent', model: 'm', version: 'v', prompt_template_id: 'p' }), 'anna')).toBe('an agent');
  });

  it('review 35.9: signed in, an edit with no user is "someone" (never "you"); a token edit says whose token', () => {
    expect(editedBy(d('2026-05-13T13:00:00.000Z', { kind: 'human' }), 'anna')).toBe('someone');
    expect(editedBy(d('2026-05-13T13:00:00.000Z', { kind: 'human', user: 'owner' }), 'anna')).toBe('owner');
    const agent = { kind: 'agent' as const, model: 'm', version: 'v', prompt_template_id: 'p' };
    expect(editedBy(d('2026-05-13T13:00:00.000Z', { ...agent, user: 'anna' }), 'anna')).toBe('an agent with your token');
    expect(editedBy(d('2026-05-13T13:00:00.000Z', { ...agent, user: 'karl' }), 'anna')).toBe('an agent with karl’s token');
    expect(editedBy(d('2026-05-13T13:00:00.000Z', { ...agent, user: 'owner' }), null)).toBe('an agent');
  });

  it('review 35.9 (I-19): the edited time is focusable and draws the focus ring', () => {
    renderPanel(baseDetail({ updated: '2026-05-13T12:30:00.000Z', updated_by: { kind: 'human', user: 'anna' } }));
    const time = screen.getByLabelText(/^edited at /);
    expect(time.getAttribute('tabindex')).toBe('0');
    expect(getComputedStyle(time).outlineStyle).not.toBe('none');
  });
});
