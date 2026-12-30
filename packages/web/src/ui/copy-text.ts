/**
 * Copy text to the clipboard, also on a page served over plain http on a LAN
 * address (the Docker server on the home network).
 *
 * Browsers only offer `navigator.clipboard` in a secure context (https or
 * localhost); on `http://192.168.x.x:3000` it is undefined, and Safari also
 * refuses it there. The fallback selects the text in an off-screen textarea and
 * runs `document.execCommand('copy')`, which every browser still honours inside
 * a click. On plain http it runs straight away, before any await, so the click
 * still counts as the user's gesture (Safari is strict about that).
 *
 * Resolves true when the text was copied, false when the browser refused.
 */
export async function copyText(text: string): Promise<boolean> {
  const secure = typeof window !== 'undefined' && window.isSecureContext !== false;
  if (secure && typeof navigator !== 'undefined' && navigator.clipboard) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // fall through to the textarea copy
    }
  }
  return typeof document !== 'undefined' && execCommandCopy(text);
}

function execCommandCopy(text: string): boolean {
  if (typeof document.execCommand !== 'function') return false;
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  // Off-screen but selectable; 16px avoids iOS zooming in on focus.
  area.style.cssText = 'position:fixed;top:0;left:-9999px;opacity:0;font-size:16px;';
  const active = document.activeElement as HTMLElement | null;
  // Inside a dialog, a textarea outside it would lose focus to the dialog's focus trap.
  (active?.closest('[role="dialog"]') ?? document.body).appendChild(area);
  try {
    area.focus();
    area.select();
    area.setSelectionRange(0, text.length);
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    area.remove();
    active?.focus?.();
  }
}
