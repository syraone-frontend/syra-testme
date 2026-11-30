// SyraOne Exams list (DESIGN.md Stage 4, §9.4).
//
// Solid-tone tile grid. Each available test is a tile painted in one of
// the four palette tones (butter / pine / tomato / ink). Reuses the
// existing listTests endpoint + normalizer. A search pill, meta
// counters, and the app-shell Dock + TopBar come from the DESIGN.md
// primitives built in earlier stages.
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import { listTests } from '../../services/test.service';
import { normalizeTest } from '../../utils/assessmentAdapters';
import { readPaginatedItems } from '../../utils/pagination';
import useLanguage from '../../hooks/useLanguage';
import useAuth from '../../hooks/useAuth';
import AppShell from '../../design/shell/AppShell';
import Dock from '../../design/shell/Dock';
import TopBar from '../../design/shell/TopBar';
import PageHead from '../../design/shell/PageHead';
import Button from '../../design/components/Button';
import PillInput from '../../design/components/PillInput';
import IconButton from '../../design/components/IconButton';
import { landCards, fileIn } from '../../design/motion';
import './ExamsSb.css';

const TONES = ['butter', 'pine', 'tomato', 'ink'];
function toneFor(index) {
  return TONES[index % TONES.length];
}

const DOCK_ITEMS = [
  { key: 'home', label: 'Home', to: '/', icon: <span aria-hidden="true">◇</span>, match: (p) => p === '/' },
  { key: 'tests', label: 'Tests', to: '/tests', icon: <span aria-hidden="true">▤</span>, match: (p) => p.startsWith('/tests') },
  { key: 'attempts', label: 'Attempts', to: '/attempts', icon: <span aria-hidden="true">✓</span>, match: (p) => p.startsWith('/attempts') || p.startsWith('/attempt-result') },
  { key: 'schedule', label: 'Schedule', to: '/schedule', icon: <span aria-hidden="true">◴</span> },
  { key: 'profile', label: 'Profile', to: '/profile', icon: <span aria-hidden="true">◉</span> },
];

const LEARNER_TABS = [
  { label: 'Overview', to: '/' },
  { label: 'Tests', to: '/tests' },
  { label: 'Attempts', to: '/attempts' },
  { label: 'Schedule', to: '/schedule' },
];

function sortNewestFirst(items) {
  return [...items].sort((a, b) => {
    const at = new Date(a.updated_at || a.created_at || 0).getTime();
    const bt = new Date(b.updated_at || b.created_at || 0).getTime();
    if (bt !== at) return bt - at;
    return String(a.title || '').localeCompare(String(b.title || ''));
  });
}

export default function ExamsSb() {
  const { t } = useLanguage();
  const { logout } = useAuth();
  const [tests, setTests] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');

  const load = () => {
    setLoading(true);
    setError('');
    listTests({ skip: 0, limit: 50 })
      .then(({ data }) => setTests(readPaginatedItems(data).map(normalizeTest)))
      .catch((err) =>
        setError(err?.response?.data?.detail || err?.message || t?.('exams_failed_to_load') || 'Failed to load tests.'),
      )
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, []);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = q
      ? tests.filter((t2) =>
          [t2.title, t2.course_title, t2.node_title, t2.exam_type]
            .filter(Boolean)
            .some((v) => String(v).toLowerCase().includes(q)),
        )
      : tests;
    return sortNewestFirst(list);
  }, [tests, search]);

  const timed = tests.filter((x) => Number(x.time_limit_minutes) > 0).length;
  const scored = tests.filter((x) => x.passing_score != null).length;

  const stats = [
    { label: 'Available', value: tests.length },
    { label: 'Timed', value: timed },
    { label: 'Scored', value: scored },
  ];

  return (
    <AppShell>
      <Dock items={DOCK_ITEMS} />

      <TopBar
        tabs={LEARNER_TABS}
        tools={
          <IconButton aria-label="Sign out" onClick={logout}>
            <span aria-hidden="true">⇥</span>
          </IconButton>
        }
      />

      <PageHead
        eyebrow={t?.('exams_available_tests') || 'Available tests'}
        title={t?.('exams_review_readiness') || 'Pick your next test.'}
        stats={stats}
        actions={<Button variant="ghost" onClick={load}>{t?.('refresh') || 'Refresh'}</Button>}
      />

      <div className="sb-exams__toolbar">
        <PillInput
          label={t?.('exams_search_tests') || 'Search tests'}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={t?.('exams_search_placeholder') || 'Title, course, type…'}
          type="search"
        />
      </div>

      {error ? (
        <div className="sb-exams__error" role="alert">
          <span>{error}</span>
          <Button variant="ghost" size="sm" onClick={load}>
            {t?.('retry') || 'Retry'}
          </Button>
        </div>
      ) : null}

      {loading ? (
        <p className="sb-exams__hint">{t?.('exams_loading_tests') || 'Loading tests…'}</p>
      ) : filtered.length === 0 ? (
        <section className="sb-exams__empty">
          <h3>
            {tests.length === 0
              ? t?.('exams_no_tests_available') || 'No tests available yet.'
              : t?.('exams_no_tests_match') || 'No tests match that search.'}
          </h3>
          <p>
            {tests.length === 0
              ? t?.('exams_assigned_tests_appear') || 'Assigned tests will show up here.'
              : t?.('exams_clear_search_restore') || 'Clear the search to see everything.'}
          </p>
        </section>
      ) : (
        <motion.ul
          className="sb-exams__grid"
          initial="hidden"
          animate="visible"
          variants={landCards}
        >
          {filtered.map((test, i) => {
            const tone = toneFor(i);
            return (
              <motion.li
                key={test.id}
                className={`sb-exam sb-exam--${tone}`}
                custom={i}
                variants={fileIn}
              >
                <Link to={`/tests/${test.id}`} className="sb-exam__link">
                  <span className="sb-exam__eyebrow">
                    {test.exam_type || 'TEST'}
                    {Number(test.max_attempts) === 1 ? ' · 1 attempt' : ''}
                  </span>
                  <h3 className="sb-exam__title">{test.title}</h3>
                  {(test.course_title || test.node_title) && (
                    <p className="sb-exam__sub">
                      {[test.course_title, test.node_title].filter(Boolean).join(' · ')}
                    </p>
                  )}
                  <dl className="sb-exam__meta">
                    <div>
                      <dt>{t?.('duration') || 'Duration'}</dt>
                      <dd>
                        {test.time_limit_minutes
                          ? `${test.time_limit_minutes} ${t?.('time_min') || 'min'}`
                          : t?.('exams_untimed') || 'Untimed'}
                      </dd>
                    </div>
                    <div>
                      <dt>{t?.('attempts') || 'Attempts'}</dt>
                      <dd>{test.max_attempts ?? 1}</dd>
                    </div>
                    <div>
                      <dt>{t?.('exams_passing') || 'Passing'}</dt>
                      <dd>{test.passing_score != null ? `${test.passing_score}%` : '—'}</dd>
                    </div>
                  </dl>
                  <span className="sb-exam__cta" aria-hidden="true">
                    {t?.('exams_open_instructions') || 'Open'} →
                  </span>
                </Link>
              </motion.li>
            );
          })}
        </motion.ul>
      )}
    </AppShell>
  );
}
