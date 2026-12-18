/**
 * The two design-kit primitives the tree explorer uses, ported from
 * design/ui_kits/web/Primitives.jsx (same markup and class names, so the
 * kit's CSS applies unchanged).
 */
import type { ButtonHTMLAttributes, ReactNode } from 'react';

interface ButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'type'> {
  variant?: 'filled' | 'tonal' | 'outlined' | 'text';
  size?: 'sm' | 'md';
  icon?: string;
  type?: 'button' | 'submit';
  children?: ReactNode;
}

export function Button({ variant = 'filled', size = 'md', icon, children, disabled, type = 'button', ...rest }: ButtonProps) {
  const cls = `btn btn-${variant} btn-${size}` + (disabled ? ' is-disabled' : '');
  return (
    <button type={type} className={cls} disabled={disabled} {...rest}>
      {icon && (
        // aria-hidden: the ligature text ("save") is not part of the button's name.
        <span className="material-symbols-rounded" aria-hidden="true">
          {icon}
        </span>
      )}
      {children}
    </button>
  );
}

interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'type' | 'title'> {
  icon: string;
  title: string;
  variant?: 'standard' | 'tonal' | 'filled' | 'outlined';
}

export function IconButton({ icon, variant = 'standard', title, ...rest }: IconButtonProps) {
  return (
    <button type="button" className={`ib ib-${variant}`} title={title} aria-label={title} {...rest}>
      <span className="material-symbols-rounded" aria-hidden="true">
        {icon}
      </span>
    </button>
  );
}
