// SyraOne Admin Schedules (DESIGN.md Stage 4b cont). List of test
// schedules + Modal create. Reuses adminApi.schedules / createSchedule /
// updateSchedule / deleteSchedule.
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
import PillInput from '../../../design/components/PillInput';
import IconButton from '../../../design/components/IconButton';
import Modal from '../../../design/components/Modal';
import { ADMIN_DOCK_ITEMS, ADMIN_TOPBAR_TABS } from '../../../design/shell/adminNav';
import { landCards } from '../../../design/motion';
import './AdminSchedulesSb.css';

function fmt(iso) { if (!iso) return '—'; try { return new Date(iso).toLocaleString(); } catch { return iso; } }

export default function AdminSchedulesSb() {
  const { logout } = useAuth();
  const { t } = useLanguage();
  const [schedules, setSchedules] = useState([]);
  const [tests, setTests] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [search, setSearch] = useState('');
  const [modal, setModal] = useState(null);
  const [form, setForm] = useState({ test_id: '', scheduled_at: '', notes: '' });
  const [modalError, setModalError] = useState('');
  const [saving, setSaving] = useState(false);
  const [confirmId, setConfirmId] = useState('');

  const load = async () => {
    setLoading(true);
    try {
      const [sRes, tRes] = await Promise.allSettled([adminApi.schedules(), adminApi.schedulableTests()]);
      setSchedules(sRes.status === 'fulfilled' ? (sRes.value.data?.items || sRes.value.data || []) : []);
      setTests(tRes.status === 'fulfilled' ? (tRes.value.data?.items || tRes.value.data || []) : []);
      setError('');
    } catch (err) {
      setError(err?.response?.data?.detail || 'Could not load schedules.');
    } finally { setLoading(false); }
  };
  useEffect(() => { void load(); }, []);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return schedules
      .filter((s) => !q || [s.test_title, s.notes].some((v) => String(v || '').toLowerCase().includes(q)))
      .sort((a, b) => new Date(b.scheduled_at || 0) - new Date(a.scheduled_at || 0));
  }, [schedules, search]);

  async function save(e) {
    e.preventDefault();
    setModalError('');
    if (!form.test_id) { setModalError('Pick a test.'); return; }
    if (!form.scheduled_at) { setModalError('Pick a date/time.'); return; }
    const payload = { test_id: form.test_id, scheduled_at: new Date(form.scheduled_at).toISOString(), notes: form.notes.trim() || null };
    setSaving(true);
    try {
      if (modal?.id) {
        await adminApi.updateSchedule(modal.id, payload);
        setNotice('Schedule updated.');
      } else {
        await adminApi.createSchedule(payload);
        setNotice('Schedule created.');
      }
      setModal(null);
      await load();
    } catch (err) {
      setModalError(err?.response?.data?.detail || 'Save failed.');
    } finally { setSaving(false); }
  }

  async function remove(id) {
    if (confirmId !== id) { setConfirmId(id); return; }
    try {
      await adminApi.deleteSchedule(id);
      setNotice('Deleted.');
      setConfirmId('');
      await load();
    } catch (err) {
      setError(err?.response?.data?.detail || 'Delete failed.');
    }
  }

  return (
    <AppShell>
      <Dock items={ADMIN_DOCK_ITEMS} />
      <TopBar tabs={ADMIN_TOPBAR_TABS} tools={<>
        <IconButton aria-label="Refresh" onClick={() => void load()}><span aria-hidden="true">↻</span></IconButton>
        <IconButton aria-label="Sign out" onClick={logout}><span aria-hidden="true">⇥</span></IconButton>
      </>} />
      <PageHead
        eyebrow="Schedules"
        title={`${schedules.length} ${schedules.length === 1 ? 'schedule' : 'schedules'}`}
        actions={<Button onClick={() => { setForm({ test_id: '', scheduled_at: '', notes: '' }); setModalError(''); setModal({}); }}>New schedule</Button>}
      />
      <div className="sb-admsch__toolbar">
        <PillInput label="Search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Test title or notes…" type="search" />
      </div>
      {error ? <div className="sb-admsch__alert sb-admsch__alert--error" role="alert">{error}</div> : null}
      {notice ? <div className="sb-admsch__alert sb-admsch__alert--ok" role="status">{notice}</div> : null}
      {loading ? <p className="sb-admsch__hint">Loading…</p> : filtered.length === 0 ? (
        <section className="sb-admsch__empty"><h3>{schedules.length === 0 ? 'No schedules yet.' : 'No schedules match.'}</h3></section>
      ) : (
        <motion.div initial="hidden" animate="visible" variants={landCards}>
          <Table>
            <thead><tr><th>Test</th><th>When</th><th>Notes</th><th></th></tr></thead>
            <tbody>
              {filtered.map((s) => (
                <tr key={s.id}>
                  <td><span className="sb-admsch__name">{s.test_title || s.exam_title || '—'}</span></td>
                  <td className="sb-table__muted">{fmt(s.scheduled_at)}</td>
                  <td className="sb-table__muted">{s.notes || '—'}</td>
                  <td>
                    <div className="sb-admsch__row-actions">
                      <Button variant="ghost" size="sm" onClick={() => { setForm({ test_id: s.test_id || s.exam_id || '', scheduled_at: s.scheduled_at ? s.scheduled_at.slice(0, 16) : '', notes: s.notes || '' }); setModalError(''); setModal({ id: s.id }); }}>Edit</Button>
                      <Button variant={confirmId === s.id ? 'danger' : 'ghost'} size="sm" onClick={() => void remove(s.id)}>{confirmId === s.id ? 'Confirm' : 'Delete'}</Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        </motion.div>
      )}
      <Modal open={Boolean(modal)} onClose={() => !saving && setModal(null)} title={modal?.id ? 'Edit schedule' : 'New schedule'} footer={<>
        <Button variant="ghost" onClick={() => setModal(null)} disabled={saving}>Cancel</Button>
        <Button onClick={save} disabled={saving}>{saving ? 'Saving…' : 'Save'}</Button>
      </>}>
        <form onSubmit={save} className="sb-admsch__form">
          {modalError ? <p className="sb-admsch__alert sb-admsch__alert--error">{modalError}</p> : null}
          <label className="sb-admsch__field">
            <span>Test</span>
            <select value={form.test_id} onChange={(e) => setForm((f) => ({ ...f, test_id: e.target.value }))} className="sb-admsch__select" disabled={saving}>
              <option value="">— Pick a test —</option>
              {tests.map((t2) => <option key={t2.id} value={t2.id}>{t2.name || t2.title}</option>)}
            </select>
          </label>
          <PillInput label="Scheduled at" type="datetime-local" value={form.scheduled_at} onChange={(e) => setForm((f) => ({ ...f, scheduled_at: e.target.value }))} disabled={saving} />
          <PillInput label="Notes" value={form.notes} onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))} disabled={saving} />
        </form>
      </Modal>
    </AppShell>
  );
}
