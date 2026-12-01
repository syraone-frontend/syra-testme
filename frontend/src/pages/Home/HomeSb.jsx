// SyraOne Home (DESIGN.md Stage 3).
//
// Bento-grid dashboard for the learner role. Admins / instructors are
// redirected elsewhere by HomeRoute, so this page targets the learner
// workspace only. Reuses the existing dashboard + attempts endpoints so
// the data layer is identical to legacy Home — only the shell changes.
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import api from '../../services/api';
import useAuth from '../../hooks/useAuth';
import useLanguage from '../../hooks/useLanguage';
import { listAttempts } from '../../services/attempt.service';
import { readPaginatedItems } from '../../utils/pagination';
import {
  normalizeAttempt,
  normalizeSchedule,
  isAttemptCompletedStatus,
} from '../../utils/assessmentAdapters';
import AppShell from '../../design/shell/AppShell';
import Dock from '../../design/shell/Dock';
import TopBar from '../../design/shell/TopBar';
import PageHead from '../../design/shell/PageHead';
import Card from '../../design/components/Card';
import Button from '../../design/components/Button';
import IconButton from '../../design/components/IconButton';
import { landCards, fileIn } from '../../design/motion';
import './HomeSb.css';

const EMPTY_DASHBOARD = {
  total_tests: 0,
  total_attempts: 0,
  completed_attempts: 0,
  in_progress_attempts: 0,
  best_score: null,
  average_score: null,
  upcoming_count: 0,
  upcoming_schedules: [],
};

const DOCK_ITEMS = [
  {
    key: 'home',
    label: 'Home',
    to: '/',
    icon: <span aria-hidden="true">◇</span>,
    match: (p) => p === '/',
  },
  {
    key: 'tests',
    label: 'Tests',
    to: '/tests',
    icon: <span aria-hidden="true">▤</span>,
    match: (p) => p.startsWith('/tests'),
  },
  {
    key: 'attempts',
    label: 'Attempts',
    to: '/attempts',
    icon: <span aria-hidden="true">✓</span>,
    match: (p) => p.startsWith('/attempts') || p.startsWith('/attempt-result'),
  },
  {
    key: 'schedule',
    label: 'Schedule',
    to: '/schedule',
    icon: <span aria-hidden="true">◴</span>,
  },
  {
    key: 'profile',
    label: 'Profile',
    to: '/profile',
    icon: <span aria-hidden="true">◉</span>,
  },
];

const LEARNER_TABS = [
  { label: 'Overview', to: '/' },
  { label: 'Tests', to: '/tests' },
  { label: 'Attempts', to: '/attempts' },
  { label: 'Schedule', to: '/schedule' },
];

function pct(value) {
  if (value == null) return '—';
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  return `${Math.round(n)}%`;
}

function fmtDate(iso) {
  if (!iso) return '';
  return new Date(iso).toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function relative(iso, t) {
  if (!iso) return t?.('home_no_upcoming_deadline') || 'No deadline';
  const diff = new Date(iso).getTime() - Date.now();
  const minutes = Math.round(diff / 60000);
  if (minutes <= 0) return t?.('home_starting_now') || 'Starting now';
  if (minutes < 60) return `${t?.('home_starts_in') || 'In'} ${minutes}m`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${t?.('home_starts_in') || 'In'} ${hours}h`;
  const days = Math.round(hours / 24);
  return `${t?.('home_starts_in') || 'In'} ${days}d`;
}

export default function HomeSb() {
  const { user, logout } = useAuth();
  const { t } = useLanguage();
  const [dash, setDash] = useState(null);
  const [attempts, setAttempts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');

  const loadAll = async () => {
    try {
      const [dashRes, attemptsRes] = await Promise.allSettled([
        api.get('dashboard/'),
        listAttempts({ skip: 0, limit: 10 }),
      ]);
      if (dashRes.status === 'fulfilled' && dashRes.value?.data) {
        const data = dashRes.value.data;
        setDash({
          ...EMPTY_DASHBOARD,
          ...data,
          upcoming_schedules: (data.upcoming_schedules || []).map(normalizeSchedule),
        });
        setError('');
      } else {
        setDash(EMPTY_DASHBOARD);
        setError(t?.('home_dashboard_unavailable') || 'Dashboard unavailable right now.');
      }
      if (attemptsRes.status === 'fulfilled') {
        const all = readPaginatedItems(attemptsRes.value?.data).map(normalizeAttempt);
        const done = all
          .filter((a) => a.is_completed || isAttemptCompletedStatus(a.status))
          .sort((a, b) => new Date(b.started_at || 0) - new Date(a.started_at || 0))
          .slice(0, 4);
        setAttempts(done);
      }
    } finally {
      setLoading(false);
    }
  };

  const refresh = async () => {
    setRefreshing(true);
    try {
      await loadAll();
    } finally {
      setRefreshing(false);
    }
  };

  useEffect(() => {
    void loadAll();
  }, []);

  const stats = useMemo(() => {
    const d = dash || EMPTY_DASHBOARD;
    return [
      { label: 'Tests', value: d.total_tests ?? 0 },
      { label: 'Attempts', value: d.total_attempts ?? 0 },
      { label: 'Best', value: pct(d.best_score) },
    ];
  }, [dash]);

  const upcoming = dash?.upcoming_schedules?.slice(0, 3) || [];
  const d = dash || EMPTY_DASHBOARD;

  return (
    <AppShell>
      <Dock items={DOCK_ITEMS} />

      <TopBar
        tabs={LEARNER_TABS}
        tools={
          <>
            <IconButton aria-label="Refresh" onClick={() => void refresh()} disabled={refreshing}>
              <span aria-hidden="true">↻</span>
            </IconButton>
            <IconButton aria-label="Sign out" onClick={logout}>
              <span aria-hidden="true">⇥</span>
            </IconButton>
          </>
        }
      />

      <PageHead
        eyebrow={t?.('home_learner_workspace') || 'Learner workspace'}
        title={`${t?.('home_welcome') || 'Welcome'}, ${user?.name || t?.('home_user') || 'learner'}`}
        stats={stats}
        actions={
          <>
            <Button as={Link} to="/tests">
              {t?.('home_browse_tests') || 'Browse tests'}
            </Button>
          </>
        }
      />

      {error ? <p className="sb-home__error" role="alert">{error}</p> : null}

      <motion.section
        className="sb-home__bento"
        initial="hidden"
        animate="visible"
        variants={landCards}
      >
        <Card className="sb-home__tile sb-home__tile--hero">
          <Card.Head
            title={t?.('home_today_glance') || 'Today at a glance'}
            subtitle={
              refreshing
                ? t?.('home_refreshing') || 'Refreshing…'
                : t?.('home_overview_text') || 'Your tests, attempts, and upcoming sessions.'
            }
          />
          <div className="sb-home__metrics">
            <Metric label="In progress" value={d.in_progress_attempts ?? 0} />
            <Metric label="Completed" value={d.completed_attempts ?? 0} />
            <Metric label="Average" value={pct(d.average_score)} />
            <Metric label="Upcoming" value={d.upcoming_count ?? 0} />
          </div>
        </Card>

        <Card className="sb-home__tile sb-home__tile--upcoming">
          <Card.Head
            title="Up next"
            tools={
              <Link to="/schedule" className="sb-home__link">
                Schedule →
              </Link>
            }
          />
          {upcoming.length === 0 ? (
            <p className="sb-home__empty">
              {t?.('home_no_upcoming') || 'Nothing scheduled right now.'}
            </p>
          ) : (
            <ul className="sb-home__list">
              {upcoming.map((item, i) => (
                <motion.li
                  key={item.id || i}
                  className="sb-home__row"
                  custom={i}
                  variants={fileIn}
                  initial="hidden"
                  animate="visible"
                >
                  <div className="sb-home__row-main">
                    <p className="sb-home__row-title">{item.exam_title || item.title || 'Session'}</p>
                    <p className="sb-home__row-sub">{fmtDate(item.scheduled_at)}</p>
                  </div>
                  <span className="sb-home__row-tag">{relative(item.scheduled_at, t)}</span>
                </motion.li>
              ))}
            </ul>
          )}
        </Card>

        <Card className="sb-home__tile sb-home__tile--attempts">
          <Card.Head
            title="Recent attempts"
            tools={
              <Link to="/attempts" className="sb-home__link">
                All →
              </Link>
            }
          />
          {attempts.length === 0 ? (
            <p className="sb-home__empty">
              {t?.('home_no_attempts') || 'No completed attempts yet.'}
            </p>
          ) : (
            <ul className="sb-home__list">
              {attempts.map((a, i) => (
                <motion.li
                  key={a.id || i}
                  className="sb-home__row"
                  custom={i}
                  variants={fileIn}
                  initial="hidden"
                  animate="visible"
                >
                  <div className="sb-home__row-main">
                    <p className="sb-home__row-title">{a.exam_title || a.test_title || 'Attempt'}</p>
                    <p className="sb-home__row-sub">{fmtDate(a.completed_at || a.started_at)}</p>
                  </div>
                  <span className="sb-home__row-tag sb-home__row-tag--score">
                    {pct(a.score_percent ?? a.score)}
                  </span>
                </motion.li>
              ))}
            </ul>
          )}
        </Card>

        <Card className="sb-home__tile sb-home__tile--shortcuts">
          <Card.Head title="Quick links" />
          <div className="sb-home__shortcuts">
            <Link to="/tests" className="sb-home__shortcut">
              <span className="sb-home__shortcut-icon" aria-hidden="true">▤</span>
              <span>Browse tests</span>
            </Link>
            <Link to="/attempts" className="sb-home__shortcut">
              <span className="sb-home__shortcut-icon" aria-hidden="true">✓</span>
              <span>Review attempts</span>
            </Link>
            <Link to="/schedule" className="sb-home__shortcut">
              <span className="sb-home__shortcut-icon" aria-hidden="true">◴</span>
              <span>Open schedule</span>
            </Link>
            <Link to="/profile" className="sb-home__shortcut">
              <span className="sb-home__shortcut-icon" aria-hidden="true">◉</span>
              <span>Profile</span>
            </Link>
          </div>
        </Card>
      </motion.section>

      {loading && !dash ? (
        <p className="sb-home__hint">{t?.('loading_dashboard') || 'Loading…'}</p>
      ) : null}
    </AppShell>
  );
}

function Metric({ label, value }) {
  return (
    <div className="sb-home__metric">
      <span className="sb-home__metric-value">{value}</span>
      <span className="sb-home__metric-label">{label}</span>
    </div>
  );
}
