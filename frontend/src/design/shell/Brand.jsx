// Brand mark — ink square + lowercase wordmark (DESIGN.md §7 top bar).
import './Brand.css';

export function Brand({ productName = 'varexam' }) {
  return (
    <div className="sb-brand">
      <span className="sb-brand__mark" aria-hidden="true">
        {/* A minimalist glyph — a solid rounded square containing a small
            diagonal slash. Replace with a project logo when one lands. */}
        <svg viewBox="0 0 24 24" width="22" height="22">
          <rect x="3" y="3" width="18" height="18" rx="5" fill="currentColor" />
          <path
            d="M8 16 L16 8"
            stroke="var(--on-ink)"
            strokeWidth="2.2"
            strokeLinecap="round"
          />
        </svg>
      </span>
      <span className="sb-brand__word">{productName}</span>
    </div>
  );
}

export default Brand;
