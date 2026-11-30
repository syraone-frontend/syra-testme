// Dock — left-floating navigation column (DESIGN.md §7 / §9.2).
//
// A fixed vertical strip of 44 px round buttons with tooltip labels, a hair
// separator, and a theme toggle at the bottom. Items are declared by the
// caller — Dock is purely presentational so each screen can scope which
// destinations are reachable. Tooltips render via CSS pseudo-elements so
// no portal / state is needed.
import { Link, useLocation } from 'react-router-dom';
import useTheme from '../../hooks/useTheme';
import './Dock.css';

function DockButton({ item }) {
  const location = useLocation();
  const active = item.match
    ? item.match(location.pathname)
    : location.pathname === item.to;
  const className = `sb-dock__btn ${active ? 'is-active' : ''}`;
  if (item.onClick) {
    return (
      <button
        type="button"
        className={className}
        onClick={item.onClick}
        data-label={item.label}
        aria-label={item.label}
      >
        {item.icon}
      </button>
    );
  }
  return (
    <Link
      to={item.to}
      className={className}
      data-label={item.label}
      aria-label={item.label}
      aria-current={active ? 'page' : undefined}
    >
      {item.icon}
    </Link>
  );
}

export function Dock({ items = [], footer = null }) {
  const { mode, cycle } = useTheme();
  const themeIcon = mode === 'dark' ? '☾' : mode === 'light' ? '☀' : '◐';
  const themeLabel =
    mode === 'dark' ? 'Dark theme' : mode === 'light' ? 'Light theme' : 'System theme';

  return (
    <nav className="sb-dock" aria-label="Primary">
      <ul className="sb-dock__list">
        {items.map((item) => (
          <li key={item.key || item.to || item.label}>
            <DockButton item={item} />
          </li>
        ))}
      </ul>
      <div className="sb-dock__sep" aria-hidden="true" />
      <div className="sb-dock__foot">
        {footer}
        <button
          type="button"
          className="sb-dock__btn sb-dock__theme"
          onClick={cycle}
          data-label={themeLabel}
          aria-label={themeLabel}
        >
          <span aria-hidden="true">{themeIcon}</span>
        </button>
      </div>
    </nav>
  );
}

export default Dock;
