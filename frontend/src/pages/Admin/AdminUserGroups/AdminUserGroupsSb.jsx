// SyraOne Admin User Groups (DESIGN.md Stage 4b cont). List + Modal
// create/edit. Reuses adminApi.userGroups + createUserGroup.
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
import './AdminUserGroupsSb.css';

export default function AdminUserGroupsSb() {
  const { logout } = useAuth();
  const { t } = useLanguage();
  const [groups, setGroups] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [search, setSearch] = useState('');
  const [modal, setModal] = useState(false);
  const [name, setName] = useState('');
  const [desc, setDesc] = useState('');
  const [modalError, setModalError] = useState('');
  const [saving, setSaving] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const { data } = await adminApi.userGroups();
      setGroups(Array.isArray(data) ? data : (data?.items || []));
      setError('');
    } catch (err) {
      setError(err?.response?.data?.detail || 'Could not load user groups.');
    } finally { setLoading(false); }
  };
  useEffect(() => { void load(); }, []);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return groups
      .filter((g) => !q || [g.name, g.description].some((v) => String(v || '').toLowerCase().includes(q)))
      .sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
  }, [groups, search]);

  async function save(e) {
    e.preventDefault();
    if (!name.trim()) { setModalError('Name required.'); return; }
    setSaving(true);
    try {
      await adminApi.createUserGroup({ name: name.trim(), description: desc.trim() });
      setNotice('Group created.');
      setModal(false); setName(''); setDesc('');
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
        eyebrow="User groups"
        title={`${groups.length} ${groups.length === 1 ? 'group' : 'groups'}`}
        actions={<Button onClick={() => { setName(''); setDesc(''); setModalError(''); setModal(true); }}>New group</Button>}
      />
      <div className="sb-admgroups__toolbar"><PillInput label="Search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Name or description…" type="search" /></div>
      {error ? <div className="sb-admgroups__alert sb-admgroups__alert--error">{error}</div> : null}
      {notice ? <div className="sb-admgroups__alert sb-admgroups__alert--ok">{notice}</div> : null}
      {loading ? <p className="sb-admgroups__hint">Loading…</p> : filtered.length === 0 ? (
        <section className="sb-admgroups__empty"><h3>No groups yet.</h3></section>
      ) : (
        <motion.div initial="hidden" animate="visible" variants={landCards}>
          <Table>
            <thead><tr><th>Name</th><th>Description</th><th>Members</th></tr></thead>
            <tbody>
              {filtered.map((g) => (
                <tr key={g.id}>
                  <td><span className="sb-admgroups__name">{g.name}</span></td>
                  <td className="sb-table__muted">{g.description || '—'}</td>
                  <td className="sb-table__muted">{g.member_count ?? g.members?.length ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </Table>
        </motion.div>
      )}
      <Modal open={modal} onClose={() => !saving && setModal(false)} title="New group" footer={<>
        <Button variant="ghost" onClick={() => setModal(false)} disabled={saving}>Cancel</Button>
        <Button onClick={save} disabled={saving}>{saving ? 'Saving…' : 'Create'}</Button>
      </>}>
        <form onSubmit={save} className="sb-admgroups__form">
          {modalError ? <p className="sb-admgroups__alert sb-admgroups__alert--error">{modalError}</p> : null}
          <PillInput label="Name" value={name} onChange={(e) => setName(e.target.value)} required disabled={saving} />
          <PillInput label="Description" value={desc} onChange={(e) => setDesc(e.target.value)} disabled={saving} />
        </form>
      </Modal>
    </AppShell>
  );
}
