/* global React */
const { useState } = React;

// =========================================================
// BUTTON
// =========================================================
function Button({ variant = "filled", size = "md", icon, children, onClick, disabled, type = "button", ...rest }) {
  const cls = `btn btn-${variant} btn-${size}` + (disabled ? " is-disabled" : "");
  return (
    <button type={type} className={cls} onClick={onClick} disabled={disabled} {...rest}>
      {icon && <span className="material-symbols-rounded">{icon}</span>}
      {children}
    </button>
  );
}

// =========================================================
// ICON BUTTON
// =========================================================
function IconButton({ icon, variant = "standard", onClick, title, ...rest }) {
  return (
    <button type="button" className={`ib ib-${variant}`} onClick={onClick} title={title} aria-label={title} {...rest}>
      <span className="material-symbols-rounded">{icon}</span>
    </button>
  );
}

// =========================================================
// FAB
// =========================================================
function Fab({ icon, label, onClick, variant = "primary" }) {
  return (
    <button type="button" className={`fab fab-${variant}`} onClick={onClick}>
      <span className="material-symbols-rounded">{icon}</span>
      {label && <span>{label}</span>}
    </button>
  );
}

// =========================================================
// CHIP
// =========================================================
function Chip({ children, selected, onClick, icon, removable, onRemove }) {
  return (
    <span className={"chip" + (selected ? " is-selected" : "")} onClick={onClick}>
      {icon && <span className="material-symbols-rounded chip-icon">{icon}</span>}
      {children}
      {removable && (
        <span className="material-symbols-rounded chip-remove" onClick={(e) => { e.stopPropagation(); onRemove?.(); }}>close</span>
      )}
    </span>
  );
}

// =========================================================
// BADGE
// =========================================================
function Badge({ children, tone = "neutral" }) {
  return <span className={`badge badge-${tone}`}>{children}</span>;
}

// =========================================================
// AVATAR
// =========================================================
function Avatar({ initials, size = "md", tone = "primary", children }) {
  return <span className={`av av-${size} av-${tone}`}>{children || initials}</span>;
}

// =========================================================
// TEXT FIELD (filled-label style)
// =========================================================
function TextField({ label, value, onChange, error, hint, type = "text", ...rest }) {
  const [focused, setFocused] = useState(false);
  return (
    <div className={"field" + (error ? " is-error" : "") + (focused ? " is-focused" : "")}>
      <span className="field-label">{label}</span>
      <input
        type={type}
        className="field-input"
        value={value || ""}
        onChange={(e) => onChange?.(e.target.value)}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        {...rest}
      />
      {(error || hint) && <div className="field-hint">{error || hint}</div>}
    </div>
  );
}

// =========================================================
// SWITCH
// =========================================================
function Switch({ checked, onChange }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      className={"switch" + (checked ? " is-on" : "")}
      onClick={() => onChange?.(!checked)}
    />
  );
}

// =========================================================
// CARD (paper surface)
// =========================================================
function Card({ children, elevation = 1, padding = "md", className = "" }) {
  return <div className={`card card-elev-${elevation} card-pad-${padding} ${className}`}>{children}</div>;
}

// =========================================================
// TOAST (snackbar)
// =========================================================
function Toast({ message, action, onAction, onDismiss }) {
  return (
    <div className="toast">
      <span className="material-symbols-rounded toast-icon">history</span>
      <span>{message}</span>
      {action && <button className="toast-action" onClick={onAction}>{action}</button>}
      <button className="toast-close" onClick={onDismiss}><span className="material-symbols-rounded">close</span></button>
    </div>
  );
}

Object.assign(window, { Button, IconButton, Fab, Chip, Badge, Avatar, TextField, Switch, Card, Toast });
