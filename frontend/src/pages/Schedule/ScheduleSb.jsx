// SyraOne Schedule (DESIGN.md Stage 5a). Upcoming + past sections with
// glass cards, countdown chips, and inline Take-test CTA. Reuses the
// existing listSchedules endpoint + normalizer.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import useLanguage from '../../hooks/useLanguage';
import useAuth from '../../hooks/useAuth';
import { listSchedules } from '../../services/schedule.service';
import { normalizeSchedule } from '../../utils/assessmentAdapters';
import AppShell from '../../design/shell/AppShell';
import Dock from '../../design/shell/Dock';
import TopBar from '../../design/shell/TopBar';
import PageHead from '../../design/shell/PageHead';
import Card from '../../design/components/Card';
import Button from '../../design/components/Button';
import IconButton from '../../design/components/IconButton';
import PillInput from '../../design/components/PillInput';
import {
  LEARNER_DOCK_ITEMS,
  LEARNER_TOPBAR_TABS,
} from '../../design/shell/learnerNav';
import { landCards, fileIn } from '../../design/motion';
import './ScheduleSb.css';

function countdown(scheduledAt, t) {
  const diff = new Date(scheduledAt) - new Date();
  if (diff <= 0) return null;
  const days = Math.floor(diff / 86400000);
  const hours = Math.floor((diff % 86400000) / 3600000);
  const mins = Math.floor((diff % 3600000) / 60000);
  const prefix = t?.('schedule_in') || 'In';
  if (days > 0) return `${prefix} ${days}d ${hours}h`;
  if (hours > 0) return `${prefix} ${hours}h ${mins}m`;
  return `${prefix} ${mins}m`;
}

function fmtDate(iso) {
  return new Date(iso).toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export default function ScheduleSb() {
  const navigate = useNavigate();
  const { t } = useLanguage();
  const { logout } = useAuth();
  const [schedules, setSchedules] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [, setTick] = useState(0);
  const intervalRef = useRef(null);

  const load = async () => {
    setLoading(true);
    try {
      const { data } = await listSchedules();
      setSchedules((data || []).map(normalizeSchedule));
      setError('');
    } catch {
      setError(t?.('schedule_load_error') || 'Could not load schedule.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
    intervalRef.current = setInterval(() => setTick((x) => x + 1), 60000);
    return () => clearInterval(intervalRef.current);
  }, []);

  const { upcoming, past } = useMemo(() => {
    const now = new Date();
    const q = search.trim().toLowerCase();
    const list = schedules.filter(
      (s) => !q || (s.test_title || s.exam_title || '').toLowerCase().includes(q),
    );
    const up = list
      .filter((s) => new Date(s.scheduled_at) >= now)
      .sort((a, b) => new Date(a.scheduled_at) - new Date(b.scheduled_at));
    const back = list
      .filter((s) => new Date(s.scheduled_at) < now)
      .sort((a, b) => new Date(b.scheduled_at) - new Date(a.scheduled_at));
    return { upcoming: up, past: back };
  }, [schedules, search]);

  const stats = [
    { label: 'Upcoming', value: upcoming.length },
    { label: 'Past', value: past.length },
  ];

  return (
    <AppShell>
      <Dock items={LEARNER_DOCK_ITEMS} />

      <TopBar
        tabs={LEARNER_TOPBAR_TABS}
        tools={
          <IconButton aria-label="Sign out" onClick={logout}>
            <span aria-hidden="true">⇥</span>
          </IconButton>
        }
      />

      <PageHead
        eyebrow={t?.('schedule_title') || 'Schedule'}
        title="What's coming up"
        stats={stats}
      />

      {schedules.length > 0 ? (
        <div className="sb-schedule__toolbar">
          <PillInput
            label={t?.('schedule_search_placeholder') || 'Search schedule'}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Test name…"
            type="search"
          />
        </div>
      ) : null}

      {error ? (
        <div className="sb-schedule__error" role="alert">
          <span>{error}</span>
          <Button variant="ghost" size="sm" onClick={() => void load()}>
            {t?.('retry') || 'Retry'}
          </Button>
        </div>
      ) : null}

      {loading ? (
        <p className="sb-schedule__hint">{t?.('schedule_loading') || 'Loading…'}</p>
      ) : schedules.length === 0 ? (
        <section className="sb-schedule__empty">
          <h3>{t?.('schedule_no_tests') || 'No sessions yet.'}</h3>
        </section>
      ) : (
        <motion.div initial="hidden" animate="visible" variants={landCards}>
          {upcoming.length > 0 ? (
            <section className="sb-schedule__section">
              <header className="sb-schedule__section-head">
                <h2>{t?.('schedule_upcoming') || 'Upcoming'}</h2>
                <span className="sb-schedule__count">{upcoming.length}</span>
              </header>
              <div className="sb-schedule__list">
                {upcoming.map((s, i) => {
                  const startsAt = new Date(s.scheduled_at);
                  const canStart = Boolean(s.exam_id) && startsAt <= new Date();
                  const cd = countdown(s.scheduled_at, t);
                  return (
                    <motion.div key={s.id} custom={i} variants={fileIn}>
                      <Card className="sb-schedule__card">
                        <div className="sb-schedule__main">
                          <h3 className="sb-schedule__title">
                            {s.test_title || s.exam_title || t?.('schedule_test_fallback') || 'Session'}
                          </h3>
                          <div className="sb-schedule__meta">
                            <span>{fmtDate(s.scheduled_at)}</span>
                            {cd ? <span className="sb-schedule__chip">{cd}</span> : null}
                            {s.access_mode ? (
                              <span className="sb-schedule__chip sb-schedule__chip--mode">
                                {s.access_mode}
                              </span>
                            ) : null}
                          </div>
                          {s.notes ? <p className="sb-schedule__notes">{s.notes}</p> : null}
                        </div>
                        <div className="sb-schedule__cta">
                          {canStart ? (
                            <Button onClick={() => navigate(`/tests/${s.exam_id}`)}>
                              {t?.('schedule_take_test') || 'Take test'}
                            </Button>
                          ) : s.exam_id ? (
                            <Button variant="ghost" disabled>
                              {t?.('schedule_starts_at_scheduled') || 'Starts later'}
                            </Button>
                          ) : (
                            <span className="sb-schedule__hint-chip">
                              {t?.('schedule_not_linked') || 'Not linked'}
                            </span>
                          )}
                        </div>
                      </Card>
                    </motion.div>
                  );
                })}
              </div>
            </section>
          ) : null}

          {past.length > 0 ? (
            <section className="sb-schedule__section">
              <header className="sb-schedule__section-head">
                <h2>{t?.('schedule_past') || 'Past'}</h2>
                <span className="sb-schedule__count">{past.length}</span>
              </header>
              <div className="sb-schedule__list">
                {past.map((s, i) => (
                  <motion.div key={s.id} custom={i} variants={fileIn}>
                    <Card className="sb-schedule__card sb-schedule__card--past">
                      <div className="sb-schedule__main">
                        <h3 className="sb-schedule__title">
                          {s.test_title || s.exam_title || t?.('schedule_test_fallback') || 'Session'}
                        </h3>
                        <div className="sb-schedule__meta">
                          <span>{fmtDate(s.scheduled_at)}</span>
                        </div>
                      </div>
                      <span className="sb-schedule__chip sb-schedule__chip--past">
                        {t?.('schedule_past') || 'Past'}
                      </span>
                    </Card>
                  </motion.div>
                ))}
              </div>
            </section>
          ) : null}
        </motion.div>
      )}
    </AppShell>
  );
}
