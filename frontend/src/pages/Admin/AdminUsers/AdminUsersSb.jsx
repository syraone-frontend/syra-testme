// SyraOne Admin Users (DESIGN.md Stage 4b cont). Table + Segmented role
// filter + Modal create/edit + reset-password. Reuses adminApi.users /
// createUser / updateUser / deleteUser / resetUserPassword unchanged.
import { useEffect, useMemo, useState, useCallback } from 'react';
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
import Segmented from '../../../design/components/Segmented';
import PillInput from '../../../design/components/PillInput';
import IconButton from '../../../design/components/IconButton';
import Modal from '../../../design/components/Modal';
import { ADMIN_DOCK_ITEMS, ADMIN_TOPBAR_TABS } from '../../../design/shell/adminNav';
import { landCards } from '../../../design/motion';
import './AdminUsersSb.css';

const ROLES = ['ADMIN', 'INSTRUCTOR', 'LEARNER'];
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const EMPTY_FORM = { user_id: '', name: '', email: '', password: '', role: 'LEARNER', is_active: true };
const PAGE_SIZE = 20;

export default function AdminUsersSb() {
  const { user, logout } = useAuth();
  const { t } = useLanguage();
  const [users, setUsers] = useState([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [search, setSearch] = useState('');
  const [role, setRole] = useState('ALL');
  const [page, setPage] = useState(0);
  const [modal, setModal] = useState(null); // { mode: 'create' | 'edit' | 'password', id? }
  const [form, setForm] = useState(EMPTY_FORM);
  const [newPassword, setNewPassword] = useState('');
  const [modalError, setModalError] = useState('');
  const [saving, setSaving] = useState(false);
  const [confirmId, setConfirmId] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = { skip: page * PAGE_SIZE, limit: PAGE_SIZE };
      if (search.trim()) params.q = search.trim();
      if (role !== 'ALL') params.role = role;
      const { data } = await adminApi.users(params);
      setUsers(readPaginatedItems(data));
      setTotal(readPaginatedTotal(data));
      setError('');
    } catch (err) {
      setError(err?.response?.data?.detail || 'Could not load users.');
    } finally { setLoading(false); }
  }, [page, search, role]);

  useEffect(() => { const t2 = setTimeout(() => void load(), 250); return () => clearTimeout(t2); }, [load]);

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  function validate(isCreate) {
    if (!form.user_id.trim()) return 'User ID required.';
    if (!form.name.trim())    return 'Name required.';
    if (!form.email.trim())   return 'Email required.';
    if (!EMAIL_RE.test(form.email.trim())) return 'Email is invalid.';
    if (isCreate && form.password.length < 8) return 'Password must be 8+ characters.';
    return '';
  }

  async function save(e) {
    e.preventDefault();
    const isCreate = modal?.mode === 'create';
    const err = validate(isCreate);
    if (err) { setModalError(err); return; }
    setSaving(true);
    try {
      if (isCreate) {
        await adminApi.createUser({
          user_id: form.user_id.trim(), name: form.name.trim(), email: form.email.trim().toLowerCase(),
          password: form.password, role: form.role, is_active: form.is_active,
        });
        setNotice('User created.');
      } else {
        await adminApi.updateUser(modal.id, {
          name: form.name.trim(), email: form.email.trim().toLowerCase(),
          role: form.role, is_active: form.is_active,
        });
        setNotice('User updated.');
      }
      setModal(null);
      await load();
    } catch (err2) {
      setModalError(err2?.response?.data?.detail || 'Save failed.');
    } finally { setSaving(false); }
  }

  async function resetPwd() {
    if (newPassword.length < 8) { setModalError('Password must be 8+ characters.'); return; }
    setSaving(true);
    try {
      await adminApi.resetUserPassword(modal.id, newPassword);
      setNotice('Password reset.');
      setModal(null);
      setNewPassword('');
    } catch (err) {
      setModalError(err?.response?.data?.detail || 'Reset failed.');
    } finally { setSaving(false); }
  }

  async function remove(id) {
    if (confirmId !== id) { setConfirmId(id); return; }
    try {
      await adminApi.deleteUser(id);
      setNotice('Deleted.');
      setConfirmId('');
      await load();
    } catch (err) {
      setError(err?.response?.data?.detail || 'Delete failed.');
    }
  }

  const roleCounts = useMemo(() => {
    const c = { ADMIN: 0, INSTRUCTOR: 0, LEARNER: 0 };
    users.forEach((u) => { if (c[u.role] != null) c[u.role] += 1; });
    return c;
  }, [users]);

  return (
    <AppShell>
      <Dock items={ADMIN_DOCK_ITEMS} />
      <TopBar tabs={ADMIN_TOPBAR_TABS} tools={<>
        <IconButton aria-label="Refresh" onClick={() => void load()}><span aria-hidden="true">↻</span></IconButton>
        <IconButton aria-label="Sign out" onClick={logout}><span aria-hidden="true">⇥</span></IconButton>
      </>} />
      <PageHead
        eyebrow="Users"
        title={`${total} total`}
        stats={ROLES.map((r) => ({ label: r, value: roleCounts[r] }))}
        actions={<Button onClick={() => { setForm(EMPTY_FORM); setModalError(''); setModal({ mode: 'create' }); }}>New user</Button>}
      />
      <div className="sb-admusers__toolbar">
        <PillInput label="Search" value={search} onChange={(e) => { setSearch(e.target.value); setPage(0); }} placeholder="Name / email / user_id…" type="search" />
        <Segmented ariaLabel="Role" value={role} onChange={(v) => { setRole(v); setPage(0); }} options={[{ value: 'ALL', label: 'All' }, ...ROLES.map((r) => ({ value: r, label: r }))]} />
      </div>
      {error ? <div className="sb-admusers__alert sb-admusers__alert--error" role="alert">{error}</div> : null}
      {notice ? <div className="sb-admusers__alert sb-admusers__alert--ok" role="status">{notice}</div> : null}
      {loading && users.length === 0 ? <p className="sb-admusers__hint">Loading…</p> : users.length === 0 ? (
        <section className="sb-admusers__empty"><h3>No users match.</h3></section>
      ) : (
        <motion.div initial="hidden" animate="visible" variants={landCards}>
          <Table>
            <thead><tr><th>User ID</th><th>Name</th><th>Email</th><th>Role</th><th>Status</th><th></th></tr></thead>
            <tbody>
              {users.map((u) => (
                <tr key={u.id}>
                  <td><code className="sb-admusers__id">{u.user_id}</code></td>
                  <td><span className="sb-admusers__name">{u.name}</span></td>
                  <td className="sb-table__muted">{u.email}</td>
                  <td><span className="sb-table__badge">{u.role}</span></td>
                  <td><span className={`sb-table__badge ${u.is_active ? 'sb-table__badge--good' : 'sb-table__badge--bad'}`}>{u.is_active ? 'active' : 'disabled'}</span></td>
                  <td>
                    <div className="sb-admusers__row-actions">
                      <Button variant="ghost" size="sm" onClick={() => { setForm({ user_id: u.user_id || '', name: u.name || '', email: u.email || '', password: '', role: u.role || 'LEARNER', is_active: u.is_active !== false }); setModalError(''); setModal({ mode: 'edit', id: u.id }); }}>Edit</Button>
                      <Button variant="ghost" size="sm" onClick={() => { setNewPassword(''); setModalError(''); setModal({ mode: 'password', id: u.id }); }}>Password</Button>
                      <Button variant={confirmId === u.id ? 'danger' : 'ghost'} size="sm" disabled={u.id === user?.id} onClick={() => void remove(u.id)}>{confirmId === u.id ? 'Confirm' : 'Delete'}</Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        </motion.div>
      )}
      {totalPages > 1 ? (
        <div className="sb-admusers__pager">
          <span className="sb-admusers__pager-info">{total} · Page {page + 1} / {totalPages}</span>
          <div className="sb-admusers__pager-btns">
            <Button variant="ghost" size="sm" disabled={page === 0} onClick={() => setPage((p) => Math.max(0, p - 1))}>←</Button>
            <Button variant="ghost" size="sm" disabled={page >= totalPages - 1} onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}>→</Button>
          </div>
        </div>
      ) : null}

      <Modal open={Boolean(modal) && modal?.mode !== 'password'} onClose={() => !saving && setModal(null)} title={modal?.mode === 'create' ? 'New user' : 'Edit user'} width="520px" footer={<>
        <Button variant="ghost" onClick={() => setModal(null)} disabled={saving}>Cancel</Button>
        <Button onClick={save} disabled={saving}>{saving ? 'Saving…' : 'Save'}</Button>
      </>}>
        <form onSubmit={save} className="sb-admusers__form">
          {modalError ? <p className="sb-admusers__alert sb-admusers__alert--error">{modalError}</p> : null}
          <PillInput label="User ID" value={form.user_id} onChange={(e) => setForm((f) => ({ ...f, user_id: e.target.value }))} required disabled={saving || modal?.mode === 'edit'} />
          <PillInput label="Name" value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} required disabled={saving} />
          <PillInput label="Email" type="email" value={form.email} onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))} required disabled={saving} />
          {modal?.mode === 'create' ? (
            <PillInput label="Password (8+ chars)" type="password" value={form.password} onChange={(e) => setForm((f) => ({ ...f, password: e.target.value }))} required disabled={saving} />
          ) : null}
          <div>
            <span className="sb-admusers__field-label">Role</span>
            <Segmented value={form.role} onChange={(v) => setForm((f) => ({ ...f, role: v }))} options={ROLES.map((r) => ({ value: r, label: r }))} />
          </div>
          <div>
            <span className="sb-admusers__field-label">Status</span>
            <Segmented value={form.is_active ? 'active' : 'disabled'} onChange={(v) => setForm((f) => ({ ...f, is_active: v === 'active' }))} options={[{ value: 'active', label: 'Active' }, { value: 'disabled', label: 'Disabled' }]} />
          </div>
        </form>
      </Modal>

      <Modal open={modal?.mode === 'password'} onClose={() => !saving && setModal(null)} title="Reset password" footer={<>
        <Button variant="ghost" onClick={() => setModal(null)} disabled={saving}>Cancel</Button>
        <Button onClick={resetPwd} disabled={saving || newPassword.length < 8}>{saving ? 'Saving…' : 'Reset'}</Button>
      </>}>
        <div className="sb-admusers__form">
          {modalError ? <p className="sb-admusers__alert sb-admusers__alert--error">{modalError}</p> : null}
          <PillInput label="New password (8+ chars)" type="password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} required disabled={saving} />
        </div>
      </Modal>
    </AppShell>
  );
}
