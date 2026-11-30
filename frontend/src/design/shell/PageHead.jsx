// PageHead — DESIGN.md §7. A single row: optional back button, the page
// title, a small stats cluster (up to 3), and an actions slot on the right.
// Pages always render this directly below the TopBar so the title entrance
// gets its own motion lane.
import { motion } from 'framer-motion';
import { useNavigate } from 'react-router-dom';
import { riseTitle } from '../motion';
import './PageHead.css';

function BackButton({ to }) {
  const navigate = useNavigate();
  return (
    <button
      type="button"
      className="sb-head__back"
      onClick={() => (to ? navigate(to) : navigate(-1))}
      aria-label="Back"
    >
      <span aria-hidden="true">←</span>
    </button>
  );
}

export function PageHead({
  title,
  eyebrow = null,
  back = false,
  backTo = null,
  stats = [],
  actions = null,
}) {
  const statsRow = stats.slice(0, 3);
  return (
    <motion.header
      className="sb-head"
      initial="hidden"
      animate="visible"
      variants={riseTitle}
    >
      <div className="sb-head__title">
        {back ? <BackButton to={backTo} /> : null}
        <div className="sb-head__text">
          {eyebrow ? <p className="sb-head__eyebrow">{eyebrow}</p> : null}
          <h1 className="sb-head__h1">{title}</h1>
        </div>
      </div>

      {statsRow.length ? (
        <ul className="sb-head__stats">
          {statsRow.map((s) => (
            <li key={s.label} className="sb-head__stat">
              <span className="sb-head__stat-value">{s.value}</span>
              <span className="sb-head__stat-label">{s.label}</span>
            </li>
          ))}
        </ul>
      ) : null}

      {actions ? <div className="sb-head__actions">{actions}</div> : null}
    </motion.header>
  );
}

export default PageHead;
