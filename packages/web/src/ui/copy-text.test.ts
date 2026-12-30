import { afterEach, describe, expect, it, vi } from 'vitest';
import { copyText } from './copy-text';

describe('copyText', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    Reflect.deleteProperty(document, 'execCommand');
  });

  it('uses the clipboard API in a secure context', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    vi.stubGlobal('isSecureContext', true);
    expect(await copyText('abc')).toBe(true);
    expect(writeText).toHaveBeenCalledWith('abc');
  });

  it('plain http on a LAN address (no clipboard API): copies through a selected textarea', async () => {
    vi.stubGlobal('navigator', { ...navigator, clipboard: undefined });
    vi.stubGlobal('isSecureContext', false);
    let selected = '';
    const exec = vi.fn(() => {
      const el = document.activeElement as HTMLTextAreaElement;
      selected = el.value.slice(el.selectionStart, el.selectionEnd);
      return true;
    });
    Object.defineProperty(document, 'execCommand', { value: exec, configurable: true });
    expect(await copyText('ssh-ed25519 AAAA key')).toBe(true);
    expect(exec).toHaveBeenCalledWith('copy');
    expect(selected).toBe('ssh-ed25519 AAAA key');
    expect(document.querySelector('textarea')).toBeNull();
  });

  it('insecure context: does not touch the clipboard API even when present (Safari refuses it)', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    vi.stubGlobal('isSecureContext', false);
    Object.defineProperty(document, 'execCommand', { value: vi.fn(() => true), configurable: true });
    expect(await copyText('x')).toBe(true);
    expect(writeText).not.toHaveBeenCalled();
  });

  it('says false when the browser refuses both ways', async () => {
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText: vi.fn().mockRejectedValue(new Error('denied')) } });
    vi.stubGlobal('isSecureContext', true);
    Object.defineProperty(document, 'execCommand', { value: vi.fn(() => false), configurable: true });
    expect(await copyText('x')).toBe(false);
  });
});
