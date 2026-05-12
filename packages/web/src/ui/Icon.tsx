import type { CSSProperties } from 'react';

/**
 * Story 3.5.3 — Material Symbols Rounded wrapper.
 *
 * The project's icon vocabulary is Material Symbols Rounded (per
 * `design/README.md`). Story 3.5.1 loads the CDN stylesheet; this component
 * renders a single glyph by name with the right class.
 *
 * **Why a wrapper instead of inline `<span class="material-symbols-rounded">`**:
 *   1. Consistent `aria-hidden` handling — purely decorative icons must be
 *      hidden from screen readers; icons with explicit labels expose them.
 *      The wrapper toggles this automatically based on the presence of
 *      `aria-label`.
 *   2. Filled variant via prop — Rootline reserves filled icons for
 *      active/selected nav states. Setting `filled` toggles a font-variation
 *      setting at the inline-style layer.
 *   3. One grep — every icon call site goes through `<Icon>`, so a future
 *      audit ("which icons does the SPA use?") is a single grep.
 *
 * Usage:
 *   <Icon name="menu" aria-label="Open menu" />        ← labeled
 *   <Icon name="check_circle" />                       ← decorative
 *   <Icon name="park" filled />                        ← filled variant
 */
export interface IconProps {
  /** Material Symbols glyph name (snake_case, e.g., `auto_awesome`). */
  name: string;
  /** Filled variant. Default false (outlined). Reserve for active states. */
  filled?: boolean;
  /** Accessible name. When provided, the icon is announced. */
  'aria-label'?: string;
  /** Force decorative-only. Default: derived from absence of aria-label. */
  'aria-hidden'?: boolean;
  /** Extra class names (e.g., MUI `sx` produced className overrides). */
  className?: string;
  /** Inline style (rare — prefer `sx` via parent). */
  style?: CSSProperties;
  /** Test hook. */
  'data-testid'?: string;
}

export function Icon({
  name,
  filled = false,
  className,
  style,
  ...rest
}: IconProps) {
  const ariaLabel = rest['aria-label'];
  const ariaHidden = rest['aria-hidden'] ?? !ariaLabel;
  const composedClassName = ['material-symbols-rounded', className].filter(Boolean).join(' ');
  const composedStyle: CSSProperties = filled
    ? { fontVariationSettings: "'FILL' 1", ...style }
    : style ?? {};
  return (
    <span
      className={composedClassName}
      style={composedStyle}
      aria-hidden={ariaHidden}
      aria-label={ariaLabel}
      data-testid={rest['data-testid']}
    >
      {name}
    </span>
  );
}
