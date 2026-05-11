import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { ErrorBoundary } from './ErrorBoundary';

function Throws(): never {
  throw new Error('boom');
}

describe('ErrorBoundary', () => {
  // React 19 logs the caught error to console.error by default. Silence that
  // for these tests so the output stays clean.
  let consoleErrorSpy: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    consoleErrorSpy.mockRestore();
  });

  it('renders children when no error is thrown', () => {
    render(
      <ErrorBoundary>
        <div>healthy child</div>
      </ErrorBoundary>,
    );
    expect(screen.getByText('healthy child')).toBeInTheDocument();
  });

  it('renders the default fallback when a child throws', () => {
    render(
      <ErrorBoundary>
        <Throws />
      </ErrorBoundary>,
    );
    expect(screen.getByText(/Something went wrong on this page/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reload' })).toBeInTheDocument();
  });

  it('renders a custom fallback when provided', () => {
    render(
      <ErrorBoundary fallback={<div>my custom fallback</div>}>
        <Throws />
      </ErrorBoundary>,
    );
    expect(screen.getByText('my custom fallback')).toBeInTheDocument();
  });

  it('calls onReload when the Reload button is clicked', () => {
    const onReload = vi.fn();
    render(
      <ErrorBoundary onReload={onReload}>
        <Throws />
      </ErrorBoundary>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Reload' }));
    expect(onReload).toHaveBeenCalledOnce();
  });

  it('does NOT auto-reset state after a custom onReload — caller controls recovery (Story 2.4 patch P4)', () => {
    const onReload = vi.fn();
    render(
      <ErrorBoundary onReload={onReload}>
        <Throws />
      </ErrorBoundary>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Reload' }));
    // Fallback should still be visible — auto-reset would re-mount Throws
    // and produce a render loop.
    expect(screen.getByText(/Something went wrong on this page/)).toBeInTheDocument();
  });

  it('resets the boundary when resetKey changes (Story 2.4 patch P3)', () => {
    const { rerender } = render(
      <ErrorBoundary resetKey="/route-a">
        <Throws />
      </ErrorBoundary>,
    );
    expect(screen.getByText(/Something went wrong on this page/)).toBeInTheDocument();

    // Change resetKey + render a healthy child. The boundary should clear.
    rerender(
      <ErrorBoundary resetKey="/route-b">
        <div>healthy child after route change</div>
      </ErrorBoundary>,
    );
    expect(screen.getByText('healthy child after route change')).toBeInTheDocument();
    expect(screen.queryByText(/Something went wrong/)).toBeNull();
  });

  it('stays sticky when resetKey does NOT change (repeated errors on the same route)', () => {
    const { rerender } = render(
      <ErrorBoundary resetKey="/route-a">
        <Throws />
      </ErrorBoundary>,
    );
    expect(screen.getByText(/Something went wrong/)).toBeInTheDocument();

    // Same resetKey + a still-healthy child. Without resetKey change, the
    // boundary keeps the fallback visible.
    rerender(
      <ErrorBoundary resetKey="/route-a">
        <div>this would be healthy</div>
      </ErrorBoundary>,
    );
    expect(screen.getByText(/Something went wrong/)).toBeInTheDocument();
    expect(screen.queryByText('this would be healthy')).toBeNull();
  });
});
