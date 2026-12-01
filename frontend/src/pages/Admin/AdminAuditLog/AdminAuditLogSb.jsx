// SyraOne Admin Audit Log (DESIGN.md Stage 4b cont). Read-only Table of
// audit events with PillInput search + action segmented + date-range
// pills + per-row expand. Reuses adminApi.auditLog + readPaginatedItems
// + readPaginatedTotal unchanged.
import { Fragment, useEffect, useState, useCallback } from 'react';
import { motion } from 'framer-motion';
import { adminApi } from '../../../services/admin.service';
import { readPaginatedItems, readPaginatedTotal } from '../../../utils/pagination';
import useAuth from '../../../hooks/useAuth';
import useLanguage from '../../../hooks/useLanguage';
import AppShell from '../../../design/shell/AppShell';
import Dock from '../../../design/shell/Dock';
import TopBar from '../../../design/shell/TopBar';
import PageHead from '../../../design/shell/PageHead';
import Table from '../../../design/components/Table';
import Button from '../../../design/components/Button';
import PillInput from '../../../design/components/PillInput';
import IconButton from '../../../design/components/IconButton';
import {
  ADMIN_DOCK_ITEMS,
  ADMIN_TOPBAR_TABS,
} from '../../../design/shell/adminNav';
import { landCards } from '../../../design/motion';
import './AdminAuditLogSb.css';

const PAGE_SIZE = 50;

function fmt(iso) {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch { return iso; }
}

function actionTone(action) {
  const a = String(action || '').toLowerCase();
  if (a.includes('delete') || a.includes('archive')) return 'bad';
  if (a.includes('publish') || a.includes('create') || a.includes('login')) return 'good';
  if (a.includes('export') || a.includes('update') || a.includes('duplicate')) return 'warn';
  return '';
}

export default function AdminAuditLogSb() {
  const { logout } = useAuth();
  const { t } = useLanguage();
  const [logs, setLogs] = useState([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [page, setPage] = useState(0);
  const [expanded, setExpanded] = useState(null);
  const [q, setQ] = useState('');
  const [action, setAction] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params = { skip: page * PAGE_SIZE, limit: PAGE_SIZE };
      if (q.trim()) params.q = q.trim();
      if (action) params.action = action;
      if (fromDate) params.from_date = fromDate;
      if (toDate) params.to_date = toDate;
      const { data } = await adminApi.auditLog(params);
      setLogs(readPaginatedItems(data));
      setTotal(readPaginatedTotal(data));
    } catch (err) {
      setError(err?.response?.data?.detail || err?.message || (t?.('admin_audit_load_error') || 'Could not load audit log.'));
      setLogs([]);
      setTotal(0);
    } finally {
      setLoading(false);
    }
  }, [page, q, action, fromDate, toDate, t]);

  useEffect(() => {
    const timer = setTimeout(() => void load(), 250);
    return () => clearTimeout(timer);
  }, [load]);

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
        eyebrow={t?.('admin_audit_title') || 'Audit log'}
        title={`${total} events`}
        stats={[{ label: 'Page size', value: PAGE_SIZE }]}
      />

      <div className="sb-adminaudit__toolbar">
        <PillInput
          label={t?.('search') || 'Search'}
          value={q}
          onChange={(e) => { setQ(e.target.value); setPage(0); }}
          placeholder={t?.('admin_audit_search_placeholder') || 'actor, resource, …'}
          type="search"
        />
        <PillInput
          label={t?.('admin_audit_action') || 'Action'}
          value={action}
          onChange={(e) => { setAction(e.target.value); setPage(0); }}
          placeholder="e.g. TEST_PUBLISHED"
        />
        <PillInput
          label={t?.('admin_audit_from') || 'From'}
          type="date"
          value={fromDate}
          onChange={(e) => { setFromDate(e.target.value); setPage(0); }}
        />
        <PillInput
          label={t?.('admin_audit_to') || 'To'}
          type="date"
          value={toDate}
          onChange={(e) => { setToDate(e.target.value); setPage(0); }}
        />
      </div>

      {error ? (
        <div className="sb-adminaudit__alert sb-adminaudit__alert--error" role="alert">
          <span>{error}</span>
          <Button variant="ghost" size="sm" onClick={() => void load()}>{t?.('retry') || 'Retry'}</Button>
        </div>
      ) : null}

      {loading && logs.length === 0 ? (
        <p className="sb-adminaudit__hint">{t?.('admin_audit_loading') || 'Loading…'}</p>
      ) : logs.length === 0 ? (
        <section className="sb-adminaudit__empty">
          <h3>{t?.('admin_audit_none') || 'No audit events match these filters.'}</h3>
        </section>
      ) : (
        <motion.div initial="hidden" animate="visible" variants={landCards}>
          <Table>
            <thead>
              <tr>
                <th>{t?.('admin_audit_when') || 'When'}</th>
                <th>{t?.('admin_audit_actor') || 'Actor'}</th>
                <th>{t?.('admin_audit_action') || 'Action'}</th>
                <th>{t?.('admin_audit_resource') || 'Resource'}</th>
                <th>{t?.('admin_audit_ip') || 'IP'}</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {logs.map((log) => {
                const tone = actionTone(log.action);
                const isOpen = expanded === log.id;
                return (
                  <Fragment key={log.id}>
                    <tr>
                      <td className="sb-table__muted">{fmt(log.created_at || log.timestamp)}</td>
                      <td>
                        <span className="sb-adminaudit__actor">
                          {log.actor_name || log.user_name || log.user_id || '—'}
                        </span>
                      </td>
                      <td>
                        <span className={`sb-table__badge ${tone ? `sb-table__badge--${tone}` : ''}`}>
                          {String(log.action || '').toLowerCase()}
                        </span>
                      </td>
                      <td className="sb-table__muted">
                        {log.resource_type ? `${log.resource_type}${log.resource_id ? ` · ${log.resource_id}` : ''}` : '—'}
                      </td>
                      <td className="sb-table__muted">{log.ip_address || '—'}</td>
                      <td>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setExpanded(isOpen ? null : log.id)}
                        >
                          {isOpen ? (t?.('admin_audit_hide') || 'Hide') : (t?.('admin_audit_details') || 'Details')}
                        </Button>
                      </td>
                    </tr>
                    {isOpen ? (
                      <tr>
                        <td colSpan={6}>
                          <pre className="sb-adminaudit__detail">
                            {JSON.stringify(log.metadata || log.details || log, null, 2)}
                          </pre>
                        </td>
                      </tr>
                    ) : null}
                  </Fragment>
                );
              })}
            </tbody>
          </Table>
        </motion.div>
      )}

      {totalPages > 1 ? (
        <div className="sb-adminaudit__pager">
          <span className="sb-adminaudit__pager-info">
            {total} · {t?.('page') || 'Page'} {page + 1} / {totalPages}
          </span>
          <div className="sb-adminaudit__pager-btns">
            <Button
              variant="ghost"
              size="sm"
              disabled={page === 0}
              onClick={() => setPage((p) => Math.max(0, p - 1))}
            >
              ←
            </Button>
            <Button
              variant="ghost"
              size="sm"
              disabled={page >= totalPages - 1}
              onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
            >
              →
            </Button>
          </div>
        </div>
      ) : null}
    </AppShell>
  );
}
