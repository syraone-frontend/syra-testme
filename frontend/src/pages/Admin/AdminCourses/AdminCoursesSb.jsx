// SyraOne Admin Courses (DESIGN.md Stage 4b cont). List + Modal create /
// edit / delete. Reuses adminApi.courses + createCourse + updateCourse +
// deleteCourse unchanged.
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
import './AdminCoursesSb.css';

const EMPTY = { title: '', description: '' };
const POOL_TITLE = 'Question Pool Library';
const POOL_DESC  = 'Hidden library course for question pool storage';

export default function AdminCoursesSb() {
  const { logout } = useAuth();
  const { t } = useLanguage();
  const [courses, setCourses] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [search, setSearch] = useState('');
  const [modal, setModal] = useState(null);
  const [form, setForm] = useState(EMPTY);
  const [modalError, setModalError] = useState('');
  const [saving, setSaving] = useState(false);
  const [confirmId, setConfirmId] = useState('');

  const load = async () => {
    setLoading(true);
    try {
      const { data } = await adminApi.courses();
      setCourses((data || []).filter((c) => !(String(c.title || '').trim() === POOL_TITLE && String(c.description || '').trim() === POOL_DESC)));
      setError('');
    } catch (err) {
      setError(err?.response?.data?.detail || 'Could not load courses.');
    } finally { setLoading(false); }
  };
  useEffect(() => { void load(); }, []);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return courses
      .filter((c) => !q || [c.title, c.description].some((v) => String(v || '').toLowerCase().includes(q)))
      .sort((a, b) => String(a.title || '').localeCompare(String(b.title || '')));
  }, [courses, search]);

  async function save(e) {
    e.preventDefault();
    if (!form.title.trim()) { setModalError('Title required.'); return; }
    setSaving(true);
    try {
      if (modal?.id) {
        await adminApi.updateCourse(modal.id, { title: form.title.trim(), description: form.description.trim() });
        setNotice('Course updated.');
      } else {
        await adminApi.createCourse({ title: form.title.trim(), description: form.description.trim() });
        setNotice('Course created.');
      }
      setModal(null);
      await load();
    } catch (err) {
      setModalError(err?.response?.data?.detail || 'Save failed.');
    } finally { setSaving(false); }
  }

  async function remove(c) {
    if (confirmId !== c.id) { setConfirmId(c.id); return; }
    try {
      await adminApi.deleteCourse(c.id);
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
        eyebrow="Courses"
        title={`${courses.length} ${courses.length === 1 ? 'course' : 'courses'}`}
        actions={<Button onClick={() => { setForm(EMPTY); setModalError(''); setModal({}); }}>New course</Button>}
      />
      <div className="sb-admcourses__toolbar"><PillInput label="Search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Title or description…" type="search" /></div>
      {error ? <div className="sb-admcourses__alert sb-admcourses__alert--error">{error}</div> : null}
      {notice ? <div className="sb-admcourses__alert sb-admcourses__alert--ok">{notice}</div> : null}
      {loading ? <p className="sb-admcourses__hint">Loading…</p> : filtered.length === 0 ? (
        <section className="sb-admcourses__empty"><h3>No courses yet.</h3></section>
      ) : (
        <motion.div initial="hidden" animate="visible" variants={landCards}>
          <Table>
            <thead><tr><th>Title</th><th>Description</th><th></th></tr></thead>
            <tbody>
              {filtered.map((c) => (
                <tr key={c.id}>
                  <td><span className="sb-admcourses__name">{c.title}</span></td>
                  <td className="sb-table__muted">{c.description || '—'}</td>
                  <td>
                    <div className="sb-admcourses__row-actions">
                      <Button variant="ghost" size="sm" onClick={() => { setForm({ title: c.title || '', description: c.description || '' }); setModalError(''); setModal({ id: c.id }); }}>Edit</Button>
                      <Button variant={confirmId === c.id ? 'danger' : 'ghost'} size="sm" onClick={() => void remove(c)}>{confirmId === c.id ? 'Confirm' : 'Delete'}</Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        </motion.div>
      )}
      <Modal open={Boolean(modal)} onClose={() => !saving && setModal(null)} title={modal?.id ? 'Edit course' : 'New course'} footer={<>
        <Button variant="ghost" onClick={() => setModal(null)} disabled={saving}>Cancel</Button>
        <Button onClick={save} disabled={saving}>{saving ? 'Saving…' : 'Save'}</Button>
      </>}>
        <form onSubmit={save} className="sb-admcourses__form">
          {modalError ? <p className="sb-admcourses__alert sb-admcourses__alert--error">{modalError}</p> : null}
          <PillInput label="Title" value={form.title} onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))} required disabled={saving} />
          <PillInput label="Description" value={form.description} onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))} disabled={saving} />
        </form>
      </Modal>
    </AppShell>
  );
}
