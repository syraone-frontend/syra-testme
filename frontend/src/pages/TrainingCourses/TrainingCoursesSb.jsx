// SyraOne TrainingCourses (DESIGN.md Stage 4b cont). Learner-facing
// catalog of courses + optional per-course node list. Reuses the same
// GET /courses/ + listTests + GET /nodes/ endpoints as legacy.
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import api from '../../services/api';
import { listTests } from '../../services/test.service';
import { normalizeTest } from '../../utils/assessmentAdapters';
import { readPaginatedItems } from '../../utils/pagination';
import useLanguage from '../../hooks/useLanguage';
import useAuth from '../../hooks/useAuth';
import AppShell from '../../design/shell/AppShell';
import Dock from '../../design/shell/Dock';
import TopBar from '../../design/shell/TopBar';
import PageHead from '../../design/shell/PageHead';
import Card from '../../design/components/Card';
import Button from '../../design/components/Button';
import PillInput from '../../design/components/PillInput';
import IconButton from '../../design/components/IconButton';
import {
  LEARNER_DOCK_ITEMS,
  LEARNER_TOPBAR_TABS,
} from '../../design/shell/learnerNav';
import { landCards, fileIn } from '../../design/motion';
import './TrainingCoursesSb.css';

const TONES = ['butter', 'pine', 'tomato', 'ink'];
const INTERNAL_POOL_TITLE = 'Question Pool Library';
const INTERNAL_POOL_DESC = 'Hidden library course for question pool storage';

function visible(course) {
  const title = String(course?.title || '').trim();
  const desc = String(course?.description || '').trim();
  return !(title === INTERNAL_POOL_TITLE && desc === INTERNAL_POOL_DESC);
}

export default function TrainingCoursesSb() {
  const navigate = useNavigate();
  const { t } = useLanguage();
  const { logout } = useAuth();
  const [courses, setCourses] = useState([]);
  const [tests, setTests] = useState([]);
  const [nodes, setNodes] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      const [cRes, eRes, nRes] = await Promise.allSettled([
        api.get('courses/'),
        listTests({ skip: 0, limit: 200 }),
        api.get('nodes/'),
      ]);
      if (cRes.status !== 'fulfilled') throw new Error('load');
      setCourses((cRes.value.data || []).filter(visible));
      setTests(eRes.status === 'fulfilled' ? readPaginatedItems(eRes.value.data).map(normalizeTest) : []);
      setNodes(nRes.status === 'fulfilled' ? (nRes.value.data || []) : []);
    } catch {
      setError(t?.('training_load_error') || 'Could not load training catalog.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void load(); }, []);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return courses
      .filter((c) => !q ||
        [c.title, c.description].some((v) => String(v || '').toLowerCase().includes(q)))
      .sort((a, b) => String(a.title || '').localeCompare(String(b.title || '')));
  }, [courses, search]);

  const nodesByCourse = useMemo(() => {
    const map = new Map();
    nodes.forEach((n) => {
      if (!n?.course_id) return;
      if (!map.has(n.course_id)) map.set(n.course_id, []);
      map.get(n.course_id).push(n);
    });
    return map;
  }, [nodes]);

  const testsByNode = useMemo(() => {
    const map = new Map();
    tests.forEach((test) => {
      const id = test.node_id || test.course_id;
      if (!id) return;
      if (!map.has(id)) map.set(id, []);
      map.get(id).push(test);
    });
    return map;
  }, [tests]);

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
        eyebrow={t?.('training_title') || 'Training'}
        title={`${courses.length} ${courses.length === 1 ? 'course' : 'courses'}`}
        stats={[
          { label: 'Tests', value: tests.length },
          { label: 'Nodes', value: nodes.length },
        ]}
      />

      <div className="sb-training__toolbar">
        <PillInput
          label={t?.('search') || 'Search'}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={t?.('training_search_placeholder') || 'Course title or description…'}
          type="search"
        />
      </div>

      {error ? (
        <div className="sb-training__alert sb-training__alert--error" role="alert">
          <span>{error}</span>
          <Button variant="ghost" size="sm" onClick={() => void load()}>{t?.('retry') || 'Retry'}</Button>
        </div>
      ) : null}

      {loading ? (
        <p className="sb-training__hint">{t?.('training_loading') || 'Loading…'}</p>
      ) : filtered.length === 0 ? (
        <section className="sb-training__empty">
          <h3>
            {courses.length === 0
              ? t?.('training_none') || 'No courses available yet.'
              : t?.('training_no_match') || 'No courses match that search.'}
          </h3>
        </section>
      ) : (
        <motion.div className="sb-training__grid" initial="hidden" animate="visible" variants={landCards}>
          {filtered.map((course, i) => {
            const tone = TONES[i % TONES.length];
            const courseNodes = nodesByCourse.get(course.id) || [];
            return (
              <motion.div key={course.id} custom={i} variants={fileIn}>
                <Card className={`sb-training__card sb-training__card--${tone}`}>
                  <Card.Head title={course.title} subtitle={course.description || null} />
                  {courseNodes.length === 0 ? (
                    <p className="sb-training__node-empty">
                      {t?.('training_no_nodes') || 'No modules in this course yet.'}
                    </p>
                  ) : (
                    <ul className="sb-training__nodes">
                      {courseNodes.map((n) => {
                        const nodeTests = testsByNode.get(n.id) || [];
                        return (
                          <li key={n.id} className="sb-training__node">
                            <div className="sb-training__node-head">
                              <span className="sb-training__node-title">{n.title}</span>
                              <span className="sb-training__node-count">
                                {nodeTests.length} {nodeTests.length === 1 ? 'test' : 'tests'}
                              </span>
                            </div>
                            {nodeTests.length ? (
                              <div className="sb-training__test-row">
                                {nodeTests.slice(0, 4).map((tt) => (
                                  <Button
                                    key={tt.id}
                                    variant="ghost"
                                    size="sm"
                                    onClick={() => navigate(`/tests/${tt.id}`)}
                                  >
                                    {tt.title}
                                  </Button>
                                ))}
                                {nodeTests.length > 4 ? (
                                  <span className="sb-training__more">+{nodeTests.length - 4}</span>
                                ) : null}
                              </div>
                            ) : null}
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </Card>
              </motion.div>
            );
          })}
        </motion.div>
      )}
    </AppShell>
  );
}
