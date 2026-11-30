// AppShell — the design-system layout wrapper (DESIGN.md §7).
//
// Composition:
//   <AppShell>
//     <TopBar />    (optional, not on auth screens)
//     <Dock />      (optional, same)
//     <main className="sb-view" data-view="…">
//       <PageHead … />
//       …page body…
//     </main>
//   </AppShell>
//
// This component is the max-width clamp and dock-aware padding wrapper only;
// callers decide which pieces to mount so the login / register / forgot-password
// screens can skip the chrome and centre a single card instead.
import { Mesh } from '../../components/Mesh';
import './AppShell.css';

export function AppShell({ bare = false, children }) {
  return (
    <>
      <Mesh />
      <div className={`sb-app ${bare ? 'sb-app--bare' : ''}`}>{children}</div>
    </>
  );
}

export default AppShell;
