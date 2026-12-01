// SyraOne Admin Live Monitor (DESIGN.md Stage 4b cont). Outer list of
// active proctoring sessions on the new shell. The in-session live
// viewer (WebSocket + canvas rendering) keeps using the legacy
// component — it's not ported here because changes risk breaking the
// real-time WS flow.
import { useCallback, useEffect, useRef, useState } from 'react';
import { Navigate, useSearchParams } from 'react-router-dom';
import { motion } from 'framer-motion';
import api from '../../../services/api';
import useAuth from '../../../hooks/useAuth';
import useLanguage from '../../../hooks/useLanguage';
import AppShell from '../../../design/shell/AppShell';
import Dock from '../../../design/shell/Dock';
import TopBar from '../../../design/shell/TopBar';
import PageHead from '../../../design/shell/PageHead';
import Card from '../../../design/components/Card';
import Button from '../../../design/components/Button';
import IconButton from '../../../design/components/IconButton';
import {
  ADMIN_DOCK_ITEMS,
  ADMIN_TOPBAR_TABS,
} from '../../../design/shell/adminNav';
import { landCards, fileIn } from '../../../design/motion';
// Import the legacy LiveViewer (named export in default file). We bring
// its full WS logic over as-is — only the OUTER chrome is rewritten.
import LegacyModule from './AdminLiveMonitor';
import './AdminLiveMonitorSb.css';

// The legacy module exports its viewer class as a named default — we
// grab it via a thin wrapper so we can mount it inside our shell.
const LegacyViewer = LegacyModule;

export default function AdminLiveMonitorSb() {
  const { tokens, logout } = useAuth();
  const { t } = useLanguage();
  const [searchParams] = useSearchParams();
  const [sessions, setSessions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [accessDenied, setAccessDenied] = useState(false);
  const [watching, setWatching] = useState(searchParams.get('attempt') || null);
  const pollRef = useRef(null);

  const fetchSessions = useCallback(async () => {
    try {
      const res = await api.get('/proctoring/admin/live');
      setSessions(res.data?.active_sessions || []);
      setAccessDenied(false);
    } catch (err) {
      if (Number(err?.response?.status) === 403) {
        setAccessDenied(true);
        setSessions([]);
      }
    } finally { setLoading(false); }
  }, []);

  useEffect(() => {
    void fetchSessions();
    if (watching) return undefined;
    pollRef.current = setInterval(fetchSessions, 5000);
    return () => clearInterval(pollRef.current);
  }, [fetchSessions, watching]);

  if (accessDenied) return <Navigate to="/access-denied" replace />;

  // While watching a specific session, delegate to the legacy viewer
  // (WS + canvas live frame + alerts panel). The design pass for the
  // viewer itself is a follow-up PR.
  if (watching) {
    return <LegacyViewer />;
  }

  return (
    <AppShell>
      <Dock items={ADMIN_DOCK_ITEMS} />
      <TopBar
        tabs={ADMIN_TOPBAR_TABS}
        tools={
          <>
            <IconButton aria-label="Refresh" onClick={() => void fetchSessions()}>
              <span aria-hidden="true">↻</span>
            </IconButton>
            <IconButton aria-label="Sign out" onClick={logout}>
              <span aria-hidden="true">⇥</span>
            </IconButton>
          </>
        }
      />

      <PageHead
        eyebrow={t?.('admin_monitor_title') || 'Live monitoring'}
        title={sessions.length === 0
          ? (t?.('admin_monitor_no_sessions') || 'No sessions in progress right now.')
          : `${sessions.length} ${sessions.length === 1 ? 'session' : 'sessions'} in progress`}
      />

      {loading && sessions.length === 0 ? (
        <p className="sb-adminlive__hint">{t?.('admin_monitor_loading') || 'Loading…'}</p>
      ) : sessions.length === 0 ? (
        <section className="sb-adminlive__empty">
          <h3>{t?.('admin_monitor_no_sessions') || 'No active proctoring sessions.'}</h3>
          <p>Sessions appear here as learners start proctored attempts.</p>
        </section>
      ) : (
        <motion.div className="sb-adminlive__grid" initial="hidden" animate="visible" variants={landCards}>
          {sessions.map((session, i) => (
            <motion.div key={session.attempt_id} custom={i} variants={fileIn}>
              <Card className="sb-adminlive__card">
                <div className="sb-adminlive__info">
                  <span className="sb-adminlive__user">{session.user_name || t?.('admin_monitor_unknown_user') || 'Unknown user'}</span>
                  <span className="sb-adminlive__exam">{session.exam_title || t?.('admin_monitor_unknown_test') || 'Unknown test'}</span>
                  <span className="sb-adminlive__meta">
                    Started {session.started_at ? new Date(session.started_at).toLocaleTimeString() : '—'}
                    {session.viewers > 0 ? ` · ${session.viewers} viewer${session.viewers === 1 ? '' : 's'}` : ''}
                  </span>
                </div>
                <Button onClick={() => setWatching(session.attempt_id)}>
                  {t?.('admin_monitor_watch_live') || 'Watch live'}
                </Button>
              </Card>
            </motion.div>
          ))}
        </motion.div>
      )}
    </AppShell>
  );
}
