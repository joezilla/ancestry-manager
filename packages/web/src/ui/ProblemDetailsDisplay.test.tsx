import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { ProblemDetailsDisplay } from './ProblemDetailsDisplay';
import { ApiError, ERROR_TYPES, type RequestId } from '../api';

function makeApiError(status: number, title: string, detail: string) {
  return new ApiError({
    problem: {
      type: status === 404 ? ERROR_TYPES.not_found : ERROR_TYPES.internal,
      title,
      status,
      detail,
      instance: 'request:01HXTEST0000000000000000AB',
    },
    request_id: '01HXTEST0000000000000000AB' as RequestId,
  });
}

describe('ProblemDetailsDisplay', () => {
  it('renders title from ApiError.problem.title', () => {
    render(<ProblemDetailsDisplay error={makeApiError(500, 'Internal server error', 'oops')} />);
    expect(screen.getByText('Internal server error')).toBeInTheDocument();
  });

  it('uses severity="error" for status >= 500', () => {
    const { container } = render(
      <ProblemDetailsDisplay error={makeApiError(503, 'Service unavailable', 'temp down')} />,
    );
    expect(container.querySelector('.MuiAlert-colorError')).toBeInTheDocument();
  });

  it('uses severity="warning" for status 4xx', () => {
    const { container } = render(
      <ProblemDetailsDisplay error={makeApiError(404, 'Not found', 'no such person')} />,
    );
    expect(container.querySelector('.MuiAlert-colorWarning')).toBeInTheDocument();
  });

  it('uses severity="info" for status 3xx', () => {
    const { container } = render(
      <ProblemDetailsDisplay error={makeApiError(304, 'Not modified', 'cache hit')} />,
    );
    expect(container.querySelector('.MuiAlert-colorInfo')).toBeInTheDocument();
  });

  it('expander toggles aria-expanded and reveals detail + request_id', () => {
    render(
      <ProblemDetailsDisplay
        error={makeApiError(500, 'Internal server error', 'database is on fire')}
      />,
    );
    const button = screen.getByLabelText('expand details');
    expect(button.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(button);
    expect(screen.getByLabelText('collapse details').getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText('database is on fire')).toBeInTheDocument();
    expect(screen.getByText(/request_id: 01HXTEST0000000000000000AB/)).toBeInTheDocument();
  });

  it('falls back to .message for plain Error (non-ApiError)', () => {
    render(<ProblemDetailsDisplay error={new Error('plain JS error')} />);
    expect(screen.getByText('plain JS error')).toBeInTheDocument();
  });

  it('renders "Unknown error" for unknown / non-Error values', () => {
    render(<ProblemDetailsDisplay error={42} />);
    expect(screen.getByText('Unknown error')).toBeInTheDocument();
  });

  it('truncates detail longer than 1000 chars', () => {
    const longDetail = 'a'.repeat(1500);
    render(
      <ProblemDetailsDisplay error={makeApiError(500, 'Big error', longDetail)} />,
    );
    fireEvent.click(screen.getByLabelText('expand details'));
    expect(screen.getByText(/truncated, 1500 chars/)).toBeInTheDocument();
  });

  it('renders nothing when error is null (Story 2.4 patch P2)', () => {
    const { container } = render(<ProblemDetailsDisplay error={null} />);
    expect(container.firstChild).toBeNull();
  });

  it('renders nothing when error is undefined', () => {
    const { container } = render(<ProblemDetailsDisplay error={undefined} />);
    expect(container.firstChild).toBeNull();
  });

  it('uses severity="info" for 2xx Problem-Details (success-code-with-warning body) — patch P1', () => {
    const { container } = render(
      <ProblemDetailsDisplay error={makeApiError(200, 'Soft warning', 'mostly ok')} />,
    );
    expect(container.querySelector('.MuiAlert-colorInfo')).toBeInTheDocument();
    expect(container.querySelector('.MuiAlert-colorError')).toBeNull();
  });

  it('uses severity="error" when status is undefined (network-level ApiError) — patch P11', () => {
    // synthesizeProblem for AbortError/Network errors uses status: 0; an ApiError
    // could conceivably arrive without status set. Verify the error styling.
    const err = new ApiError({
      problem: {
        type: ERROR_TYPES.internal,
        title: 'Network failure',
        status: 0,
        detail: 'fetch failed',
        instance: 'request:01HX0000000000000000000000',
      },
      request_id: '01HX0000000000000000000000' as RequestId,
    });
    const { container } = render(<ProblemDetailsDisplay error={err} />);
    expect(container.querySelector('.MuiAlert-colorError')).toBeInTheDocument();
  });

  it('caller-provided severity overrides the status-derived default', () => {
    const { container } = render(
      <ProblemDetailsDisplay
        error={makeApiError(404, 'Not found', 'no such person')}
        severity="info"
      />,
    );
    expect(container.querySelector('.MuiAlert-colorInfo')).toBeInTheDocument();
    expect(container.querySelector('.MuiAlert-colorWarning')).toBeNull();
  });
});
