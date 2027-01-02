import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { AttachmentThumb } from './AttachmentThumb';

/** Story 26.5 — thumbnail → full image → fallback; a reused tile starts again for a new attachment. */
describe('AttachmentThumb', () => {
  it('falls back thumbnail → full image → fallback', () => {
    render(<AttachmentThumb attachmentId="AT-1" alt="pic" fallback={<span>icon</span>} />);
    const img = screen.getByAltText('pic');
    expect(img).toHaveAttribute('src', '/api/attachment_thumbnail/AT-1');
    fireEvent.error(img);
    expect(screen.getByAltText('pic')).toHaveAttribute('src', '/api/serve_attachment/AT-1');
    fireEvent.error(screen.getByAltText('pic'));
    expect(screen.getByText('icon')).toBeInTheDocument();
  });

  it("Story 26.5 review: reused for another attachment, it starts at that one's thumbnail", () => {
    const { rerender } = render(<AttachmentThumb attachmentId="AT-1" alt="pic" fallback={<span>icon</span>} />);
    fireEvent.error(screen.getByAltText('pic'));
    fireEvent.error(screen.getByAltText('pic'));
    expect(screen.getByText('icon')).toBeInTheDocument();
    rerender(<AttachmentThumb attachmentId="AT-2" alt="pic" fallback={<span>icon</span>} />);
    expect(screen.getByAltText('pic')).toHaveAttribute('src', '/api/attachment_thumbnail/AT-2');
  });

  it('main’s copy (a deleted photo’s ghost tile) says branch=main and never falls back to the full image', () => {
    render(<AttachmentThumb attachmentId="AT-1" alt="pic" fromMain fallback={<span>icon</span>} />);
    expect(screen.getByAltText('pic')).toHaveAttribute('src', '/api/attachment_thumbnail/AT-1?branch=main');
    fireEvent.error(screen.getByAltText('pic'));
    expect(screen.getByText('icon')).toBeInTheDocument();
    expect(screen.queryByAltText('pic')).toBeNull();
  });
});
