import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ConflictPair } from './ConflictPair';
import type { Conclusion } from './types';

const stmt = (over: Partial<Conclusion>): Conclusion => ({
  id: over.id ?? 'C-X',
  fact: over.fact ?? 'birth-date',
  value: over.value ?? '1850-01-15',
  surety: over.surety ?? 'medium',
  preferred: over.preferred ?? false,
  ...over,
});

describe('ConflictPair', () => {
  it('renders a single statement passthrough (no group chrome)', () => {
    render(
      <ConflictPair fact="birth-date" statements={[stmt({ id: 'C-1' })]} preferredId="C-1">
        <div data-conclusion-id="C-1">only statement</div>
      </ConflictPair>,
    );
    // No group header, no testid for the wrapper.
    expect(screen.queryByTestId('conflict-pair')).toBeNull();
    expect(screen.getByText('only statement')).toBeDefined();
  });

  it('renders the group header for 2+ statements', () => {
    render(
      <ConflictPair
        fact="birth-date"
        statements={[stmt({ id: 'C-1', preferred: true }), stmt({ id: 'C-2' })]}
        preferredId="C-1"
      >
        <div data-conclusion-id="C-1">preferred (1850)</div>
        <div data-conclusion-id="C-2">other (1851)</div>
      </ConflictPair>,
    );
    const wrapper = screen.getByTestId('conflict-pair');
    expect(wrapper).toBeDefined();
    expect(wrapper.getAttribute('data-fact')).toBe('birth-date');
    expect(screen.getByText(/Two views of this fact/i)).toBeDefined();
    expect(screen.getByText(/2 statements/)).toBeDefined();
  });

  it('renders all statements at full opacity (neither dimmed)', () => {
    render(
      <ConflictPair
        fact="birth-date"
        statements={[stmt({ id: 'C-1', preferred: true }), stmt({ id: 'C-2' })]}
        preferredId="C-1"
      >
        <div data-conclusion-id="C-1">preferred</div>
        <div data-conclusion-id="C-2">competing</div>
      </ConflictPair>,
    );
    // Both children are present in the DOM tree under the wrapper.
    const wrapper = screen.getByTestId('conflict-pair');
    expect(wrapper.querySelector('[data-conclusion-id="C-1"]')?.textContent).toBe('preferred');
    expect(wrapper.querySelector('[data-conclusion-id="C-2"]')?.textContent).toBe('competing');
    // No `opacity: 0.x` styling on either — the visual contract is that
    // non-preferred statements stay at full opacity.
    const competing = wrapper.querySelector('[data-conclusion-id="C-2"]') as HTMLElement;
    expect(competing.style.opacity).toBe('');
  });

  it('exposes the fact key on the wrapper for downstream selectors', () => {
    render(
      <ConflictPair
        fact="death-place"
        statements={[stmt({ id: 'C-1' }), stmt({ id: 'C-2' })]}
        preferredId=""
      >
        <div data-conclusion-id="C-1">A</div>
        <div data-conclusion-id="C-2">B</div>
      </ConflictPair>,
    );
    expect(screen.getByTestId('conflict-pair').getAttribute('data-fact')).toBe('death-place');
  });

  it('handles three-statement ranked display (all visible)', () => {
    render(
      <ConflictPair
        fact="birth-year"
        statements={[
          stmt({ id: 'C-1', preferred: true }),
          stmt({ id: 'C-2' }),
          stmt({ id: 'C-3' }),
        ]}
        preferredId="C-1"
      >
        <div data-conclusion-id="C-1">baptismal record (1850)</div>
        <div data-conclusion-id="C-2">census (1851)</div>
        <div data-conclusion-id="C-3">gravestone (1849)</div>
      </ConflictPair>,
    );
    expect(screen.getByText(/3 statements/)).toBeDefined();
    expect(screen.getByText('baptismal record (1850)')).toBeDefined();
    expect(screen.getByText('census (1851)')).toBeDefined();
    expect(screen.getByText('gravestone (1849)')).toBeDefined();
  });
});
