// SyraOne Admin Reports (DESIGN.md Stage 4b cont). Scheduled-reports
// list + Modal create. Reuses adminApi.reportSchedules /
// createReportSchedule / runReportSchedule / deleteReportSchedule.
import { useEffect, useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import { adminApi } from '../../../services/admin.service';
import useAuth from '../../../hooks/useAuth';
import useLanguage from '../../../hooks/useLanguage';
import AppShell from '../../../design/shell/AppShell';
import Dock from '../../../design/shell/Dock';
import TopBar from '../../../design/shell/TopBar';
import PageHead from '../../../design/shell/PageHead';
import Table from '../../../design/components/Table';
import Button from '../../../design/components/Button';
import Segmented from '../../../design/components/Segmented';
import PillInput from '../../../design/components/PillInput';
import IconButton from '../../../design/components/IconButton';
import Modal from '../../../design/components/Modal';
import {
  ADMIN_DOCK_ITEMS,
  ADMIN_TOPBAR_TABS,
} from '../../../design/shell/adminNav';
import { landCards } from '../../../design/motion';
import './AdminReportsSb.css';

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const TYPES = [
  { value: 'attempt-summary', label: 'Attempt summary' },
  { value: 'risk-alerts',     label: 'Risk alerts' },
  { value: 'usage',           label: 'Usage' },
];

function parseRecipients(raw) {
  return [...new Set(raw.split(/[,;\s]+/).map((e) => e.trim().toLowerCase()).filter(Boolean))];
}

function fmt(value) {
  if (!value) return 'Never';
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? 'Never' : d.toLocaleString();
}

export default function AdminReportsSb() {
  const { logout } = useAuth();
  const { t } = useLanguage();
  const [schedules, setSchedules] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState('ALL');
  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState({ name: '', report_type: 'attempt-summary', schedule_cron: '0 8 * * *', recipients: '' });
  const [modalError, setModalError] = useState('');
  const [creating, setCreating] = useState(false);
  const [runningId, setRunningId] = useState('');
  const [deletingId, setDeletingId] = useState('');
  const [confirmId, setConfirmId] = useState('');

  const load = async () => {
    setLoading(true);
    try {
      const { data } = await adminApi.reportSchedules();
      setSchedules(data || []);
      setError('');
    } catch (err) {
      setError(err?.response?.data?.detail || t?.('admin_reports_load_error') || 'Could not load schedules.');
    } finally { setLoading(false); }
  };

  useEffect(() => { void load(); }, []);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return schedules
      .filter((s) => typeFilter === 'ALL' || s.report_type === typeFilter)
      .filter((s) => !q || [s.name, (s.recipients || []).join(',')].some((v) => String(v || '').toLowerCase().includes(q)))
      .sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
  }, [schedules, search, typeFilter]);

  async function create(e) {
    e.preventDefault();
    setModalError('');
    const name = form.name.trim();
    if (!name) { setModalError('Name is required.'); return; }
    const cron = form.schedule_cron.trim();
    if (!cron) { setModalError('Cron expression is required.'); return; }
    const recipients = parseRecipients(form.recipients);
    const invalid = recipients.find((e2) => !EMAIL_RE.test(e2));
    if (invalid) { setModalError(`Invalid email: ${invalid}`); return; }
    setCreating(true);
    try {
      await adminApi.createReportSchedule({ name, report_type: form.report_type, schedule_cron: cron, recipients });
      setNotice('Schedule created.');
      setModalOpen(false);
      setForm({ name: '', report_type: 'attempt-summary', schedule_cron: '0 8 * * *', recipients: '' });
      await load();
    } catch (err) {
      setModalError(err?.response?.data?.detail || 'Create failed.');
    } finally { setCreating(false); }
  }

  async function run(id) {
    setRunningId(id);
    setError('');
    setNotice('');
    try {
      await adminApi.runReportSchedule(id);
      setNotice('Report run queued.');
      await load();
    } catch (err) {
      setError(err?.response?.data?.detail || 'Run failed.');
    } finally { setRunningId(''); }
  }

  async function remove(id) {
    if (confirmId !== id) { setConfirmId(id); return; }
    setDeletingId(id);
    try {
      await adminApi.deleteReportSchedule(id);
      setNotice('Schedule deleted.');
      setConfirmId('');
      await load();
    } catch (err) {
      setError(err?.response?.data?.detail || 'Delete failed.');
    } finally { setDeletingId(''); }
  }

  return (
    <AppShell>
      <Dock items={ADMIN_DOCK_ITEMS} />
      <TopBar
        tabs={ADMIN_TOPBAR_TABS}
        tools={
          <>
            <IconButton aria-label="Refresh" onClick={() => void load()}><span aria-hidden="true">↻</span></IconButton>
            <IconButton aria-label="Sign out" onClick={logout}><span aria-hidden="true">⇥</span></IconButton>
          </>
        }
      />

      <PageHead
        eyebrow={t?.('admin_reports_title') || 'Scheduled reports'}
        title={`${schedules.length} ${schedules.length === 1 ? 'schedule' : 'schedules'}`}
        actions={<Button onClick={() => { setModalError(''); setModalOpen(true); }}>New schedule</Button>}
      />

      <div className="sb-adminreports__toolbar">
        <PillInput
          label="Search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Name or recipient…"
          type="search"
        />
        <Segmented
          ariaLabel="Type"
          value={typeFilter}
          onChange={setTypeFilter}
          options={[{ value: 'ALL', label: 'All' }, ...TYPES]}
        />
      </div>

      {error ? <div className="sb-adminreports__alert sb-adminreports__alert--error" role="alert">{error}</div> : null}
      {notice ? <div className="sb-adminreports__alert sb-adminreports__alert--ok" role="status">{notice}</div> : null}

      {loading ? (
        <p className="sb-adminreports__hint">Loading…</p>
      ) : filtered.length === 0 ? (
        <section className="sb-adminreports__empty">
          <h3>{schedules.length === 0 ? 'No report schedules yet.' : 'No schedules match.'}</h3>
          {schedules.length === 0 ? <Button onClick={() => setModalOpen(true)}>Create the first</Button> : null}
        </section>
      ) : (
        <motion.div initial="hidden" animate="visible" variants={landCards}>
          <Table>
            <thead>
              <tr>
                <th>Name</th>
                <th>Type</th>
                <th>Cron</th>
                <th>Recipients</th>
                <th>Last run</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((s) => (
                <tr key={s.id}>
                  <td><span className="sb-adminreports__name">{s.name}</span></td>
                  <td><span className="sb-table__badge">{s.report_type}</span></td>
                  <td className="sb-table__muted"><code>{s.schedule_cron}</code></td>
                  <td className="sb-table__muted">{(s.recipients || []).length}</td>
                  <td className="sb-table__muted">{fmt(s.last_run_at)}</td>
                  <td>
                    <div className="sb-adminreports__row-actions">
                      <Button variant="ghost" size="sm" onClick={() => void run(s.id)} disabled={runningId === s.id}>
                        {runningId === s.id ? 'Running…' : 'Run'}
                      </Button>
                      <Button
                        variant={confirmId === s.id ? 'danger' : 'ghost'}
                        size="sm"
                        onClick={() => void remove(s.id)}
                        disabled={deletingId === s.id}
                      >
                        {confirmId === s.id ? 'Confirm' : 'Delete'}
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        </motion.div>
      )}

      <Modal
        open={modalOpen}
        onClose={() => !creating && setModalOpen(false)}
        title="New report schedule"
        width="520px"
        footer={
          <>
            <Button variant="ghost" onClick={() => setModalOpen(false)} disabled={creating}>Cancel</Button>
            <Button onClick={create} disabled={creating}>{creating ? 'Creating…' : 'Create'}</Button>
          </>
        }
      >
        <form onSubmit={create} className="sb-adminreports__form">
          {modalError ? <p className="sb-adminreports__alert sb-adminreports__alert--error">{modalError}</p> : null}
          <PillInput label="Name" value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} required disabled={creating} />
          <div>
            <span className="sb-adminreports__field-label">Type</span>
            <Segmented value={form.report_type} onChange={(v) => setForm((f) => ({ ...f, report_type: v }))} options={TYPES} />
          </div>
          <PillInput
            label="Cron expression"
            value={form.schedule_cron}
            onChange={(e) => setForm((f) => ({ ...f, schedule_cron: e.target.value }))}
            placeholder="0 8 * * *"
            disabled={creating}
          />
          <PillInput
            label="Recipients"
            value={form.recipients}
            onChange={(e) => setForm((f) => ({ ...f, recipients: e.target.value }))}
            placeholder="a@example.com, b@example.com"
            disabled={creating}
          />
        </form>
      </Modal>
    </AppShell>
  );
}
