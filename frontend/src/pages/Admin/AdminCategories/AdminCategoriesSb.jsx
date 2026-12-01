// SyraOne Admin Categories (DESIGN.md Stage 4b cont). List + create /
// edit / delete via Modal primitive. Reuses adminApi.categories +
// create/update/deleteCategory unchanged.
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
import './AdminCategoriesSb.css';

const TYPE_OPTIONS = [
  { value: 'TEST',     label: 'Test' },
  { value: 'TRAINING', label: 'Training' },
  { value: 'SURVEY',   label: 'Survey' },
];
const EMPTY = { name: '', type: 'TEST', description: '' };

function resolveError(err, fallback) {
  if (err?.userMessage) return err.userMessage;
  const detail = err?.response?.data?.detail;
  return typeof detail === 'string' ? detail : fallback;
}

export default function AdminCategoriesSb() {
  const { user, logout } = useAuth();
  const { t } = useLanguage();
  const isAdmin = user?.role === 'ADMIN';
  const [categories, setCategories] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [typeFilter, setTypeFilter] = useState('ALL');
  const [search, setSearch] = useState('');
  const [modal, setModal] = useState(null); // {mode:'create'|'edit', id?}
  const [form, setForm] = useState(EMPTY);
  const [saving, setSaving] = useState(false);
  const [modalError, setModalError] = useState('');
  const [deleteBusyId, setDeleteBusyId] = useState('');

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      const { data } = await adminApi.categories();
      setCategories(Array.isArray(data) ? data : data?.items || []);
    } catch (err) {
      setError(resolveError(err, t?.('admin_categories_load_error') || 'Could not load categories.'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void load(); }, []);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return categories
      .filter((c) => (typeFilter === 'ALL' || c.type === typeFilter))
      .filter((c) => !q || [c.name, c.description].some((v) => String(v || '').toLowerCase().includes(q)))
      .sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
  }, [categories, typeFilter, search]);

  const openCreate = () => {
    setForm(EMPTY);
    setModalError('');
    setModal({ mode: 'create' });
  };

  const openEdit = (cat) => {
    setForm({ name: cat.name || '', type: cat.type || 'TEST', description: cat.description || '' });
    setModalError('');
    setModal({ mode: 'edit', id: cat.id });
  };

  const close = () => { if (!saving) setModal(null); };

  async function save(e) {
    e.preventDefault();
    setModalError('');
    const payload = {
      name: form.name.trim(),
      type: form.type,
      description: form.description.trim(),
    };
    if (!payload.name) {
      setModalError(t?.('admin_categories_name_required') || 'Name is required.');
      return;
    }
    setSaving(true);
    try {
      if (modal?.mode === 'edit') {
        await adminApi.updateCategory(modal.id, payload);
        setNotice(t?.('admin_categories_updated') || 'Category updated.');
      } else {
        await adminApi.createCategory(payload);
        setNotice(t?.('admin_categories_created') || 'Category created.');
      }
      setModal(null);
      await load();
    } catch (err) {
      setModalError(resolveError(err, t?.('admin_categories_save_failed') || 'Could not save category.'));
    } finally {
      setSaving(false);
    }
  }

  async function remove(cat) {
    if (!window.confirm(`${t?.('admin_categories_delete_confirm') || 'Delete this category?'} — ${cat.name}`)) return;
    setDeleteBusyId(cat.id);
    setError('');
    setNotice('');
    try {
      await adminApi.deleteCategory(cat.id);
      setNotice(t?.('admin_categories_deleted') || 'Category deleted.');
      await load();
    } catch (err) {
      setError(resolveError(err, t?.('admin_categories_delete_failed') || 'Could not delete.'));
    } finally {
      setDeleteBusyId('');
    }
  }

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
        eyebrow={t?.('admin_categories_title') || 'Categories'}
        title={`${categories.length} total`}
        stats={TYPE_OPTIONS.map((opt) => ({
          label: opt.label,
          value: categories.filter((c) => c.type === opt.value).length,
        }))}
        actions={isAdmin ? <Button onClick={openCreate}>{t?.('admin_categories_new') || 'New category'}</Button> : null}
      />

      <div className="sb-admincats__toolbar">
        <PillInput
          label={t?.('search') || 'Search'}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={t?.('admin_categories_search_placeholder') || 'Name or description…'}
          type="search"
        />
        <Segmented
          ariaLabel="Filter by type"
          value={typeFilter}
          onChange={setTypeFilter}
          options={[
            { value: 'ALL', label: 'All' },
            ...TYPE_OPTIONS,
          ]}
        />
      </div>

      {error ? (
        <div className="sb-admincats__alert sb-admincats__alert--error" role="alert">
          <span>{error}</span>
          <Button variant="ghost" size="sm" onClick={() => void load()}>{t?.('retry') || 'Retry'}</Button>
        </div>
      ) : null}
      {notice ? <div className="sb-admincats__alert sb-admincats__alert--ok" role="status">{notice}</div> : null}

      {loading ? (
        <p className="sb-admincats__hint">{t?.('admin_categories_loading') || 'Loading…'}</p>
      ) : filtered.length === 0 ? (
        <section className="sb-admincats__empty">
          <h3>{t?.('admin_categories_none') || 'No categories yet.'}</h3>
          {isAdmin ? <Button onClick={openCreate}>{t?.('admin_categories_new') || 'New category'}</Button> : null}
        </section>
      ) : (
        <motion.div initial="hidden" animate="visible" variants={landCards}>
          <Table>
            <thead>
              <tr>
                <th>{t?.('name') || 'Name'}</th>
                <th>{t?.('type') || 'Type'}</th>
                <th>{t?.('description') || 'Description'}</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((cat) => (
                <tr key={cat.id}>
                  <td><span className="sb-admincats__name">{cat.name}</span></td>
                  <td>
                    <span className="sb-table__badge">{(cat.type || 'TEST').toLowerCase()}</span>
                  </td>
                  <td className="sb-table__muted">{cat.description || '—'}</td>
                  <td>
                    {isAdmin ? (
                      <div className="sb-admincats__row-actions">
                        <Button variant="ghost" size="sm" onClick={() => openEdit(cat)}>{t?.('edit') || 'Edit'}</Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={deleteBusyId === cat.id}
                          onClick={() => void remove(cat)}
                        >
                          {t?.('delete') || 'Delete'}
                        </Button>
                      </div>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        </motion.div>
      )}

      <Modal
        open={Boolean(modal)}
        onClose={close}
        title={modal?.mode === 'edit' ? (t?.('admin_categories_edit') || 'Edit category') : (t?.('admin_categories_new') || 'New category')}
        subtitle={t?.('admin_categories_modal_sub') || 'Groups tests, trainings, or surveys.'}
        footer={
          <>
            <Button variant="ghost" onClick={close} disabled={saving}>{t?.('cancel') || 'Cancel'}</Button>
            <Button onClick={save} disabled={saving}>
              {saving ? (t?.('saving') || 'Saving…') : (t?.('save') || 'Save')}
            </Button>
          </>
        }
      >
        <form onSubmit={save} className="sb-admincats__form">
          {modalError ? <p className="sb-admincats__alert sb-admincats__alert--error" role="alert">{modalError}</p> : null}
          <PillInput
            label={t?.('name') || 'Name'}
            value={form.name}
            onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
            required
            disabled={saving}
          />
          <div className="sb-admincats__field">
            <span className="sb-admincats__field-label">{t?.('type') || 'Type'}</span>
            <Segmented
              value={form.type}
              onChange={(v) => setForm((f) => ({ ...f, type: v }))}
              options={TYPE_OPTIONS}
            />
          </div>
          <PillInput
            label={t?.('description') || 'Description'}
            value={form.description}
            onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
            disabled={saving}
          />
        </form>
      </Modal>
    </AppShell>
  );
}
