'use client';

// On/off toggle (role="switch"). Controlled: the parent owns `checked`.
//   <Switch checked={on} onChange={setOn} label="Email me about new matches" />
// Prefer `labelledBy` when a visible text node already names the setting, so the name is read once, not twice.
export default function Switch({ checked, onChange, label, labelledBy, describedBy, disabled = false, id, className = '' }) {
  return (
    <button
      type="button"
      role="switch"
      id={id}
      className={`switch ${className}`.trim()}
      aria-checked={checked}
      aria-label={labelledBy ? undefined : label}
      aria-labelledby={labelledBy}
      aria-describedby={describedBy}
      disabled={disabled}
      onClick={() => onChange(!checked)}
    />
  );
}
