// SyraOne Attempts (DESIGN.md Stage 5a). Segmented status filter + Table
// primitive. Reuses listAttempts + normalizeAttempt so the data layer
// stays identical to legacy Attempts.
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import useLanguage from '../../hooks/useLanguage';
import useAuth from '../../hooks/useAuth';
import { listAttempts } from '../../services/attempt.service';
import {
  attemptStatusLabel,
  isAttemptCompletedStatus,
  normalizeAttempt,
} from '../../utils/assessmentAdapters';
import { readPaginatedItems } from '../../utils/pagination';
import AppShell from '../../design/shell/AppShell';
import Dock from '../../design/shell/Dock';
import TopBar from '../../design/shell/TopBar';
import PageHead from '../../design/shell/PageHead';
import Table from '../../design/components/Table';
import Button from '../../design/components/Button';
import Segmented from '../../design/components/Segmented';
import PillInput from '../../design/components/PillInput';
import IconButton from '../../design/components/IconButton';
import {
  LEARNER_DOCK_ITEMS,
  LEARNER_TOPBAR_TABS,
} from '../../design/shell/learnerNav';
import './AttemptsSb.css';

const PAGE_SIZE = 20;

function fmtDate(iso) {
  if (!iso) return '—';
  return new Date(iso).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function fmtDuration(start, end, t) {
  if (!start || !end) return '—';
  const min = Math.floor((new Date(end) - new Date(start)) / 60000);
  return `${min} ${t?.('time_min') || 'min'}`;
}

function badgeTone(status) {
  if (status === 'IN_PROGRESS') return 'warn';
  if (isAttemptCompletedStatus(status)) return 'good';
  return '';
}

export default function AttemptsSb() {
  const { t } = useLanguage();
  const { logout } = useAuth();
  const navigate = useNavigate();
  const [attempts, setAttempts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('all');
  const [page, setPage] = useState(1);

  const load = async () => {
    setLoading(true);
    try {
      const { data } = await listAttempts({ skip: 0, limit: 50 });
      setAttempts(readPaginatedItems(data).map(normalizeAttempt));
      setError('');
    } catch (err) {
      setError(err?.response?.data?.detail || err?.message || 'Failed to load attempts.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const completed = useMemo(
    () => attempts.filter((a) => a.is_completed || isAttemptCompletedStatus(a.status)),
    [attempts],
  );
  const inProgress = useMemo(
    () => attempts.filter((a) => a.status === 'IN_PROGRESS'),
    [attempts],
  );

  const avg = completed.length
    ? Math.round(completed.reduce((s, a) => s + (a.score || 0), 0) / completed.length)
    : 0;
  const best = completed.length ? Math.max(...completed.map((a) => a.score || 0)) : 0;

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return attempts
      .filter((a) => {
        if (status === 'completed' && !isAttemptCompletedStatus(a.status)) return false;
        if (status === 'in_progress' && a.status !== 'IN_PROGRESS') return false;
        if (q) {
          const name = (a.test_title || a.exam_title || '').toLowerCase();
          if (!name.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => new Date(b.started_at || 0) - new Date(a.started_at || 0));
  }, [attempts, search, status]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const paged = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  const open = (a) => {
    if (!a?.id) return;
    if (a.status === 'IN_PROGRESS') navigate(`/attempts/${a.id}/take`);
    else navigate(`/attempts/${a.id}`);
  };

  const stats = [
    { label: 'Total', value: attempts.length },
    { label: 'Completed', value: completed.length },
    { label: 'Best', value: `${best}%` },
  ];

  return (
    <AppShell>
      <Dock items={LEARNER_DOCK_ITEMS} />

      <TopBar
        tabs={LEARNER_TOPBAR_TABS}
        tools={
          <>
            <IconButton aria-label="Refresh" onClick={() => void load()}>
              <span aria-hidden="true">↻</span>
            </IconButton>
            <IconButton aria-label="Sign out" onClick={logout}>
              <span aria-hidden="true">⇥</span>
            </IconButton>
          </>
        }
      />

      <PageHead
        eyebrow={t?.('attempts_your_attempts') || 'Your attempts'}
        title={`${completed.length} completed · ${avg}% average`}
        stats={stats}
      />

      <div className="sb-attempts__toolbar">
        <PillInput
          label={t?.('attempts_search_placeholder') || 'Search attempts'}
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1);
          }}
          placeholder="Test name…"
          type="search"
        />
        <Segmented
          ariaLabel="Filter attempts by status"
          value={status}
          onChange={(v) => {
            setStatus(v);
            setPage(1);
          }}
          options={[
            { value: 'all', label: 'All', count: attempts.length },
            { value: 'completed', label: 'Completed', count: completed.length },
            { value: 'in_progress', label: 'In progress', count: inProgress.length },
          ]}
        />
      </div>

      {error ? (
        <div className="sb-attempts__error" role="alert">
          <span>{error}</span>
          <Button variant="ghost" size="sm" onClick={() => void load()}>
            {t?.('retry') || 'Retry'}
          </Button>
        </div>
      ) : null}

      {loading ? (
        <p className="sb-attempts__hint">{t?.('attempts_retry_loading') || 'Loading…'}</p>
      ) : paged.length === 0 ? (
        <section className="sb-attempts__empty">
          <h3>
            {attempts.length === 0
              ? t?.('attempts_no_attempts_yet') || 'No attempts yet.'
              : t?.('attempts_no_match_filters') || 'No attempts match these filters.'}
          </h3>
        </section>
      ) : (
        <Table>
          <thead>
            <tr>
              <th>{t?.('attempts_th_test') || 'Test'}</th>
              <th>{t?.('status') || 'Status'}</th>
              <th>{t?.('score') || 'Score'}</th>
              <th>{t?.('date') || 'Started'}</th>
              <th>{t?.('duration') || 'Duration'}</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {paged.map((a) => {
              const tone = badgeTone(a.status);
              return (
                <tr key={a.id}>
                  <td>
                    <span className="sb-attempts__name">
                      {a.test_title || a.exam_title || t?.('attempts_test') || 'Test'}
                    </span>
                  </td>
                  <td>
                    <span className={`sb-table__badge ${tone ? `sb-table__badge--${tone}` : ''}`}>
                      {attemptStatusLabel(a.status, t)}
                    </span>
                  </td>
                  <td>
                    {a.score != null ? (
                      <div className="sb-attempts__score">
                        <span className={a.score < 60 ? 'sb-attempts__score-bad' : 'sb-attempts__score-good'}>
                          {a.score}%
                        </span>
                        <div className="sb-attempts__bar">
                          <div
                            className={a.score < 60 ? 'sb-attempts__bar-fill sb-attempts__bar-fill--bad' : 'sb-attempts__bar-fill'}
                            style={{ width: `${Math.min(a.score, 100)}%` }}
                          />
                        </div>
                      </div>
                    ) : (
                      <span className="sb-table__muted">—</span>
                    )}
                  </td>
                  <td className="sb-table__muted">{fmtDate(a.started_at)}</td>
                  <td className="sb-table__muted">{fmtDuration(a.started_at, a.submitted_at, t)}</td>
                  <td>
                    <Button
                      size="sm"
                      variant={a.status === 'IN_PROGRESS' ? 'ink' : 'ghost'}
                      onClick={() => open(a)}
                    >
                      {a.status === 'IN_PROGRESS'
                        ? t?.('attempts_resume_attempt') || 'Resume'
                        : t?.('attempts_open_result') || 'Open'}
                    </Button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </Table>
      )}

      {totalPages > 1 ? (
        <div className="sb-attempts__pager">
          <span className="sb-attempts__pager-info">
            {filtered.length} · {t?.('page') || 'Page'} {page} / {totalPages}
          </span>
          <div className="sb-attempts__pager-btns">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              disabled={page === 1}
            >
              ←
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              disabled={page === totalPages}
            >
              →
            </Button>
          </div>
        </div>
      ) : null}
    </AppShell>
  );
}
