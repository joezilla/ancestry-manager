import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router';
import { useGoToBranch } from './use-branch-navigation';

/** Story 29.4, review 29.8 — going to a branch keeps a path's own query and hash; an empty path means this page. */
function Probe({ branch, path }: { branch: string; path?: string }) {
  const goTo = useGoToBranch();
  const l = useLocation();
  return (
    <>
      <div data-testid="where">{`${l.pathname}${l.search}${l.hash}`}</div>
      <button type="button" onClick={() => goTo(branch, path)}>
        go
      </button>
    </>
  );
}
const go = (url: string, branch: string, path?: string) => {
  const { unmount } = render(
    <MemoryRouter initialEntries={[url]}>
      <Probe branch={branch} {...(path !== undefined ? { path } : {})} />
    </MemoryRouter>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'go' }));
  const where = screen.getByTestId('where').textContent;
  unmount();
  return where;
};

describe('useGoToBranch', () => {
  it('keeps the current page without a path, and with an empty one', () => {
    expect(go('/people?q=keller', 'dev')).toBe('/people?q=keller&branch=dev');
    expect(go('/people?q=keller', 'dev', '')).toBe('/people?q=keller&branch=dev');
  });
  it('a path brings its own query and hash; main drops the branch', () => {
    expect(go('/people', 'hypo/bremen', '/history?abandoned=x')).toBe('/history?abandoned=x&branch=hypo%2Fbremen');
    expect(go('/people', 'dev', '/people/P-1#facts')).toBe('/people/P-1?branch=dev#facts');
    expect(go('/people?branch=dev', 'main', '/history?branch_name=main#top')).toBe('/history?branch_name=main#top');
  });
});
