// Table — DESIGN.md §9.7. A thin wrapper that applies the token-driven
// styling to a standard <table>. Callers compose their own thead / tbody
// so complex cells (progress bars, badges, action buttons) stay in
// the caller's JSX.
import './Table.css';

export function Table({ className = '', children, ...rest }) {
  return (
    <div className={`sb-table-wrap ${className}`}>
      <table className="sb-table" {...rest}>{children}</table>
    </div>
  );
}

export default Table;
