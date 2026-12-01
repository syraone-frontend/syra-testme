// Segmented — pill control for a small, mutually-exclusive set of options
// (DESIGN.md §9.1). Think "status filter" or "view mode" — three-ish items.
// For wizards / large option sets, use a different control.
import './Segmented.css';

export function Segmented({ value, onChange, options = [], ariaLabel, className = '' }) {
  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      className={`sb-seg ${className}`}
    >
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            role="radio"
            aria-checked={active}
            className={`sb-seg__opt ${active ? 'is-active' : ''}`}
            onClick={() => !active && onChange?.(opt.value)}
          >
            <span>{opt.label}</span>
            {opt.count != null ? <span className="sb-seg__count">{opt.count}</span> : null}
          </button>
        );
      })}
    </div>
  );
}

export default Segmented;
