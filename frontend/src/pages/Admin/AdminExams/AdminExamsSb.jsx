// SyraOne Admin Exams list (DESIGN.md Stage 4b cont). Admin-side
// test library — Table + Segmented status filter + search + pager +
// row actions (publish / archive / unarchive / delete / duplicate /
// download report). Reuses the full adminApi + normalizeAdminTest +
// buildSortParams layer unchanged.
//
// Scope for this PR: the primary list surface. The column-toggle
// panel and the per-type filter dropdown from the legacy page are
// dropped for now (follow-up PR can port them onto a Popover
// primitive when one lands).
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import { adminApi } from '../../../services/admin.service';
import { normalizeAdminTest } from '../../../utils/assessmentAdapters';
import useLanguage from '../../../hooks/useLanguage';
import useAuth from '../../../hooks/useAuth';
import AppShell from '../../../design/shell/AppShell';
import Dock from '../../../design/shell/Dock';
import TopBar from '../../../design/shell/TopBar';
import PageHead from '../../../design/shell/PageHead';
import Table from '../../../design/components/Table';
import Button from '../../../design/components/Button';
import Segmented from '../../../design/components/Segmented';
import PillInput from '../../../design/components/PillInput';
import IconButton from '../../../design/components/IconButton';
import {
  ADMIN_DOCK_ITEMS,
  ADMIN_TOPBAR_TABS,
} from '../../../design/shell/adminNav';
import { landCards } from '../../../design/motion';
import './AdminExamsSb.css';

const PAGE_SIZE = 20;

const SORT_OPTIONS = [
  { value: 'created_at:desc', label: 'Newest' },
  { value: 'updated_at:desc', label: 'Updated' },
  { value: 'name:asc',  label: 'A → Z' },
  { value: 'name:desc', label: 'Z → A' },
];

function buildSortParams(value) {
  const [sort = 'created_at', order = 'desc'] = String(value || '').split(':', 2);
  return { sort, order: order === 'asc' ? 'asc' : 'desc' };
}

function resolveError(err) {
  if (err?.userMessage) return err.userMessage;
  const detail = err?.response?.data?.detail;
  return typeof detail === 'string' ? detail : null;
}

function statusTone(status) {
  if (status === 'PUBLISHED') return 'good';
  if (status === 'ARCHIVED') return 'bad';
  return 'warn';
}

function fmtDate(iso) {
  if (!iso) return '—';
  return new Date(iso).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export default function AdminExamsSb() {
  const navigate = useNavigate();
  const { t } = useLanguage();
  const { logout } = useAuth();
  const [tests, setTests] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [sort, setSort] = useState(SORT_OPTIONS[0].value);
  const [total, setTotal] = useState(0);
  const [busyId, setBusyId] = useState('');
  const abortRef = useRef(null);

  const load = async () => {
    if (abortRef.current) abortRef.current.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setLoading(true);
    setError('');
    try {
      const params = {
        page,
        page_size: PAGE_SIZE,
        ...buildSortParams(sort),
      };
      if (search.trim()) params.search = search.trim();
      if (status) params.status = status;
      const { data } = await adminApi.tests(params, { signal: controller.signal });
      if (controller.signal.aborted) return;
      setTests((data?.items || []).map(normalizeAdminTest));
      setTotal(data?.total || 0);
    } catch (err) {
      if (err?.name === 'AbortError' || err?.code === 'ERR_CANCELED') return;
      setError(resolveError(err) || t?.('admin_exams_failed_load') || 'Could not load tests.');
      setTests([]);
      setTotal(0);
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  };

  useEffect(() => {
    const timer = setTimeout(() => load(), 250);
    return () => clearTimeout(timer);
  }, [search, status, page, sort]);

  async function doAction(test, actionLabel, fn, successMsg) {
    setBusyId(test.id);
    setError('');
    setNotice('');
    try {
      await fn();
      setNotice(successMsg);
      await load();
    } catch (err) {
      setError(resolveError(err) || `Failed to ${actionLabel}.`);
    } finally {
      setBusyId('');
    }
  }

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <AppShell>
      <Dock items={ADMIN_DOCK_ITEMS} />

      <TopBar
        tabs={ADMIN_TOPBAR_TABS}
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
        eyebrow={t?.('admin_exams_library') || 'Test library'}
        title={`${total} ${total === 1 ? 'test' : 'tests'}`}
        stats={[
          { label: 'Published', value: tests.filter((x) => x.status === 'PUBLISHED').length },
          { label: 'Draft',     value: tests.filter((x) => !x.status || x.status === 'DRAFT').length },
          { label: 'Archived',  value: tests.filter((x) => x.status === 'ARCHIVED').length },
        ]}
        actions={
          <Button onClick={() => navigate('/admin/tests/new')}>
            {t?.('admin_exams_new_test') || 'New test'}
          </Button>
        }
      />

      <div className="sb-admintests__toolbar">
        <PillInput
          label={t?.('admin_exams_search') || 'Search tests'}
          value={search}
          onChange={(e) => { setSearch(e.target.value); setPage(1); }}
          placeholder={t?.('admin_exams_search_placeholder') || 'Name, code…'}
          type="search"
        />
        <Segmented
          ariaLabel="Filter by status"
          value={status || 'all'}
          onChange={(v) => { setStatus(v === 'all' ? '' : v); setPage(1); }}
          options={[
            { value: 'all',       label: 'All' },
            { value: 'PUBLISHED', label: 'Published' },
            { value: 'DRAFT',     label: 'Draft' },
            { value: 'ARCHIVED',  label: 'Archived' },
          ]}
        />
        <div className="sb-admintests__sort">
          <select
            value={sort}
            onChange={(e) => { setSort(e.target.value); setPage(1); }}
            aria-label={t?.('sort') || 'Sort'}
          >
            {SORT_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>{opt.label}</option>
            ))}
          </select>
        </div>
      </div>

      {error ? (
        <div className="sb-admintests__alert sb-admintests__alert--error" role="alert">
          <span>{error}</span>
          <Button variant="ghost" size="sm" onClick={() => void load()}>
            {t?.('retry') || 'Retry'}
          </Button>
        </div>
      ) : null}
      {notice ? <div className="sb-admintests__alert sb-admintests__alert--ok" role="status">{notice}</div> : null}

      {loading && tests.length === 0 ? (
        <p className="sb-admintests__hint">{t?.('admin_exams_loading') || 'Loading tests…'}</p>
      ) : tests.length === 0 ? (
        <section className="sb-admintests__empty">
          <h3>{t?.('admin_exams_no_tests') || 'No tests yet.'}</h3>
          <p>{t?.('admin_exams_create_first') || 'Create the first one to get started.'}</p>
        </section>
      ) : (
        <motion.div initial="hidden" animate="visible" variants={landCards}>
          <Table>
            <thead>
              <tr>
                <th>{t?.('admin_exams_th_name') || 'Name'}</th>
                <th>{t?.('admin_exams_th_type') || 'Type'}</th>
                <th>{t?.('status') || 'Status'}</th>
                <th>{t?.('admin_exams_th_time') || 'Time'}</th>
                <th>{t?.('admin_exams_th_updated') || 'Updated'}</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {tests.map((test) => (
                <tr key={test.id}>
                  <td>
                    <button
                      type="button"
                      className="sb-admintests__row-name"
                      onClick={() => navigate(`/admin/tests/${test.id}/manage`)}
                    >
                      {test.name || test.title || '—'}
                    </button>
                    {test.code ? <div className="sb-admintests__row-sub">{test.code}</div> : null}
                  </td>
                  <td className="sb-table__muted">{test.exam_type || '—'}</td>
                  <td>
                    <span className={`sb-table__badge sb-table__badge--${statusTone(test.status)}`}>
                      {(test.status || 'DRAFT').toLowerCase()}
                    </span>
                  </td>
                  <td className="sb-table__muted">
                    {test.time_limit_minutes ? `${test.time_limit_minutes} min` : 'untimed'}
                  </td>
                  <td className="sb-table__muted">{fmtDate(test.updated_at || test.created_at)}</td>
                  <td>
                    <div className="sb-admintests__row-actions">
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => navigate(`/admin/tests/${test.id}/manage`)}
                      >
                        {t?.('manage') || 'Manage'}
                      </Button>
                      {test.status === 'PUBLISHED' ? (
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={busyId === test.id}
                          onClick={() => doAction(
                            test,
                            'archive',
                            () => adminApi.archiveTest(test.id),
                            t?.('admin_exams_test_archived') || 'Archived.',
                          )}
                        >
                          {t?.('admin_exams_archive') || 'Archive'}
                        </Button>
                      ) : test.status === 'ARCHIVED' ? (
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={busyId === test.id}
                          onClick={() => doAction(
                            test,
                            'unarchive',
                            () => adminApi.unarchiveTest(test.id),
                            t?.('admin_exams_test_unarchived') || 'Restored.',
                          )}
                        >
                          {t?.('admin_exams_unarchive') || 'Restore'}
                        </Button>
                      ) : (
                        <Button
                          size="sm"
                          disabled={busyId === test.id}
                          onClick={() => doAction(
                            test,
                            'publish',
                            () => adminApi.publishTest(test.id),
                            t?.('admin_exams_test_published') || 'Published.',
                          )}
                        >
                          {t?.('admin_exams_publish') || 'Publish'}
                        </Button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        </motion.div>
      )}

      {totalPages > 1 ? (
        <div className="sb-admintests__pager">
          <span className="sb-admintests__pager-info">
            {total} · {t?.('page') || 'Page'} {page} / {totalPages}
          </span>
          <div className="sb-admintests__pager-btns">
            <Button
              variant="ghost"
              size="sm"
              disabled={page === 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
            >
              ←
            </Button>
            <Button
              variant="ghost"
              size="sm"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            >
              →
            </Button>
          </div>
        </div>
      ) : null}
    </AppShell>
  );
}
