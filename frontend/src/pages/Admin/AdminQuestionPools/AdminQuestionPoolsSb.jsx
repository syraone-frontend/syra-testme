// SyraOne Admin Question Pools (DESIGN.md Stage 4b cont). List of
// reusable question banks + Modal create/edit. Reuses adminApi.question
// Pools + create/update + the pool detail route.
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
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
import './AdminQuestionPoolsSb.css';

const EMPTY = { name: '', description: '' };

export default function AdminQuestionPoolsSb() {
  const navigate = useNavigate();
  const { logout } = useAuth();
  const { t } = useLanguage();
  const [pools, setPools] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [search, setSearch] = useState('');
  const [modal, setModal] = useState(null);
  const [form, setForm] = useState(EMPTY);
  const [modalError, setModalError] = useState('');
  const [saving, setSaving] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const { data } = await adminApi.questionPools();
      setPools(Array.isArray(data) ? data : (data?.items || []));
      setError('');
    } catch (err) {
      setError(err?.response?.data?.detail || 'Could not load question pools.');
    } finally { setLoading(false); }
  };
  useEffect(() => { void load(); }, []);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return pools
      .filter((p) => !q || [p.name, p.description].some((v) => String(v || '').toLowerCase().includes(q)))
      .sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
  }, [pools, search]);

  async function save(e) {
    e.preventDefault();
    setModalError('');
    if (!form.name.trim()) { setModalError('Name is required.'); return; }
    setSaving(true);
    try {
      if (modal?.id) {
        await adminApi.updateQuestionPool(modal.id, { name: form.name.trim(), description: form.description.trim() });
        setNotice('Pool updated.');
      } else {
        await adminApi.createQuestionPool({ name: form.name.trim(), description: form.description.trim() });
        setNotice('Pool created.');
      }
      setModal(null);
      await load();
    } catch (err) {
      setModalError(err?.response?.data?.detail || 'Save failed.');
    } finally { setSaving(false); }
  }

  return (
    <AppShell>
      <Dock items={ADMIN_DOCK_ITEMS} />
      <TopBar tabs={ADMIN_TOPBAR_TABS} tools={<>
        <IconButton aria-label="Refresh" onClick={() => void load()}><span aria-hidden="true">↻</span></IconButton>
        <IconButton aria-label="Sign out" onClick={logout}><span aria-hidden="true">⇥</span></IconButton>
      </>} />
      <PageHead
        eyebrow="Question pools"
        title={`${pools.length} ${pools.length === 1 ? 'pool' : 'pools'}`}
        actions={<Button onClick={() => { setForm(EMPTY); setModalError(''); setModal({}); }}>New pool</Button>}
      />
      <div className="sb-qpools__toolbar">
        <PillInput label="Search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Name or description…" type="search" />
      </div>
      {error ? <div className="sb-qpools__alert sb-qpools__alert--error" role="alert">{error}</div> : null}
      {notice ? <div className="sb-qpools__alert sb-qpools__alert--ok" role="status">{notice}</div> : null}
      {loading ? <p className="sb-qpools__hint">Loading…</p> : filtered.length === 0 ? (
        <section className="sb-qpools__empty"><h3>{pools.length === 0 ? 'No pools yet.' : 'No pools match.'}</h3></section>
      ) : (
        <motion.div initial="hidden" animate="visible" variants={landCards}>
          <Table>
            <thead><tr><th>Name</th><th>Description</th><th>Questions</th><th></th></tr></thead>
            <tbody>
              {filtered.map((p) => (
                <tr key={p.id}>
                  <td><button type="button" className="sb-qpools__name" onClick={() => navigate(`/admin/question-pools/${p.id}`)}>{p.name}</button></td>
                  <td className="sb-table__muted">{p.description || '—'}</td>
                  <td className="sb-table__muted">{p.question_count ?? p.questions?.length ?? '—'}</td>
                  <td>
                    <div className="sb-qpools__row-actions">
                      <Button variant="ghost" size="sm" onClick={() => navigate(`/admin/question-pools/${p.id}`)}>Open</Button>
                      <Button variant="ghost" size="sm" onClick={() => { setForm({ name: p.name || '', description: p.description || '' }); setModalError(''); setModal({ id: p.id }); }}>Edit</Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        </motion.div>
      )}
      <Modal open={Boolean(modal)} onClose={() => !saving && setModal(null)} title={modal?.id ? 'Edit pool' : 'New pool'} footer={<>
        <Button variant="ghost" onClick={() => setModal(null)} disabled={saving}>Cancel</Button>
        <Button onClick={save} disabled={saving}>{saving ? 'Saving…' : 'Save'}</Button>
      </>}>
        <form onSubmit={save} className="sb-qpools__form">
          {modalError ? <p className="sb-qpools__alert sb-qpools__alert--error">{modalError}</p> : null}
          <PillInput label="Name" value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} required disabled={saving} />
          <PillInput label="Description" value={form.description} onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))} disabled={saving} />
        </form>
      </Modal>
    </AppShell>
  );
}
