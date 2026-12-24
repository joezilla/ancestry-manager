import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { PersonAvatar } from './parts';
import type { TreePerson } from './model';

const base: TreePerson = { id: 'P-1', given: 'August Theodor', surname: 'Rosenmeyer', sex: 'm', sources: 0 };

const renderAvatar = (p: TreePerson) =>
  render(
    <MemoryRouter>
      <PersonAvatar p={p} variant="m" />
    </MemoryRouter>,
  );

describe('PersonAvatar', () => {
  it('shows the profile photo when there is one', () => {
    const { container } = renderAvatar({ ...base, portrait: 'attachments/img/august.jpg' });
    const img = container.querySelector('img')!;
    expect(img.getAttribute('src')).toBe('/api/attachment?path=attachments%2Fimg%2Faugust.jpg');
    expect(screen.getByTestId('tree-avatar-photo').className).toContain('x4-av-photo');
  });

  it('a portrait record is shown by id (git or blob; Story 26.4b); a legacy filename by path', () => {
    const { container, unmount } = renderAvatar({ ...base, portrait_attachment_id: 'AT-01HX5K3J9P0E2VKQ8M2NWNZA0X' });
    expect(container.querySelector('img')!.getAttribute('src')).toBe('/api/serve_attachment/AT-01HX5K3J9P0E2VKQ8M2NWNZA0X');
    unmount();
    const git = renderAvatar({ ...base, portrait: 'attachments/img/a.jpg', portrait_attachment_id: 'AT-01HX5K3J9P0E2VKQ8M2NWNZA0X' });
    expect(git.container.querySelector('img')!.getAttribute('src')).toBe('/api/serve_attachment/AT-01HX5K3J9P0E2VKQ8M2NWNZA0X');
  });

  it('falls back to initials without a photo, or when it fails to load', () => {
    const { container, unmount } = renderAvatar(base);
    expect(container.querySelector('img')).toBeNull();
    expect(container.textContent).toBe('AR');
    unmount();
    const second = renderAvatar({ ...base, portrait: 'attachments/img/missing.jpg' });
    fireEvent.error(second.container.querySelector('img')!);
    expect(second.container.querySelector('img')).toBeNull();
    expect(second.container.textContent).toBe('AR');
  });
});
