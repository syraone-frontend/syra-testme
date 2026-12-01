// LegacyShell — wraps a legacy page (the ones not yet rewritten) with
// the new AppShell + Dock + TopBar so the global navigation is on the
// design system while the page body keeps its existing markup.
//
// Usage:
//   export default function AdminFooSb() {
//     return <LegacyShell variant="admin"><LegacyAdminFoo /></LegacyShell>;
//   }
//
// The variant picks the dock + tab definitions (admin vs learner). This
// is a scaffolding primitive to retire during Stage 7 once every page
// has a proper Sb body.
import Dock from './Dock';
import TopBar from './TopBar';
import AppShell from './AppShell';
import IconButton from '../components/IconButton';
import useAuth from '../../hooks/useAuth';
import {
  ADMIN_DOCK_ITEMS,
  ADMIN_TOPBAR_TABS,
} from './adminNav';
import {
  LEARNER_DOCK_ITEMS,
  LEARNER_TOPBAR_TABS,
} from './learnerNav';
import './LegacyShell.css';

export default function LegacyShell({ variant = 'admin', children }) {
  const { logout } = useAuth();
  const dockItems = variant === 'learner' ? LEARNER_DOCK_ITEMS : ADMIN_DOCK_ITEMS;
  const tabs      = variant === 'learner' ? LEARNER_TOPBAR_TABS : ADMIN_TOPBAR_TABS;
  return (
    <AppShell>
      <Dock items={dockItems} />
      <TopBar
        tabs={tabs}
        tools={
          <IconButton aria-label="Sign out" onClick={logout}>
            <span aria-hidden="true">⇥</span>
          </IconButton>
        }
      />
      <div className="sb-legacy-wrap">{children}</div>
    </AppShell>
  );
}
