// TopBar — DESIGN.md §7. Brand on the left, a centred travelling tab-pill in
// the middle, and an icon-button tools cluster on the right. Tabs are
// declared by the caller so every screen controls what it surfaces.
import { useLayoutEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import Brand from './Brand';
import IconButton from '../components/IconButton';
import { PRODUCT_NAME } from '../../config/brand';
import './TopBar.css';

function TabPill({ tabs }) {
  const location = useLocation();
  const containerRef = useRef(null);
  const [indicator, setIndicator] = useState(null);

  const activeIndex = tabs.findIndex((t) =>
    t.match ? t.match(location.pathname) : location.pathname === t.to,
  );

  useLayoutEffect(() => {
    if (activeIndex < 0 || !containerRef.current) {
      setIndicator(null);
      return;
    }
    const el = containerRef.current.querySelectorAll('.sb-topbar__tab')[activeIndex];
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const parent = containerRef.current.getBoundingClientRect();
    setIndicator({ x: rect.left - parent.left, w: rect.width });
  }, [activeIndex, location.pathname, tabs.length]);

  if (!tabs.length) return null;

  return (
    <div className="sb-topbar__tabs" ref={containerRef}>
      {indicator ? (
        <span
          className="sb-topbar__indicator"
          style={{ transform: `translateX(${indicator.x}px)`, width: indicator.w }}
          aria-hidden="true"
        />
      ) : null}
      {tabs.map((tab, i) => (
        <Link
          key={tab.to}
          to={tab.to}
          className={`sb-topbar__tab ${i === activeIndex ? 'is-active' : ''}`}
        >
          {tab.label}
        </Link>
      ))}
    </div>
  );
}

export function TopBar({ tabs = [], tools = null, brandTo = '/' }) {
  return (
    <header className="sb-topbar" role="banner">
      <Link to={brandTo} className="sb-topbar__brand" aria-label={PRODUCT_NAME || 'varexam'}>
        <Brand productName={PRODUCT_NAME?.toLowerCase?.() || 'varexam'} />
      </Link>

      <TabPill tabs={tabs} />

      <div className="sb-topbar__tools">{tools}</div>
    </header>
  );
}

TopBar.IconButton = IconButton;

export default TopBar;
