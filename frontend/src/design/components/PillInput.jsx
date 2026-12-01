// Pill input — DESIGN.md §9.2. 42px pill, line-2 border, glass-2 fill.
// Includes a label + optional hint for use inside forms.
import { forwardRef, useId } from 'react';
import './PillInput.css';

export const PillInput = forwardRef(function PillInput(
  {
    label,
    hint,
    error,
    id,
    className = '',
    required,
    ...rest
  },
  ref,
) {
  const autoId = useId();
  const resolvedId = id || autoId;
  return (
    <div className={`sb-pin ${error ? 'is-error' : ''} ${className}`}>
      {label ? (
        <label htmlFor={resolvedId} className="sb-pin__label">
          {label}
          {required ? <span aria-hidden="true"> *</span> : null}
        </label>
      ) : null}
      <input
        ref={ref}
        id={resolvedId}
        aria-required={required || undefined}
        aria-invalid={error ? true : undefined}
        className="sb-pin__input"
        {...rest}
      />
      {hint || error ? (
        <p className={`sb-pin__hint ${error ? 'sb-pin__hint--error' : ''}`} role={error ? 'alert' : undefined}>
          {error || hint}
        </p>
      ) : null}
    </div>
  );
});

export default PillInput;
