// SyraOne Admin Templates (DESIGN.md Stage 4b cont). List + Modal
// create/edit/delete for exam templates (reusable settings bundles).
// Reuses adminApi.examTemplates + create/update/deleteExamTemplate.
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
import './AdminTemplatesSb.css';

function resolveError(err, fallback) {
  if (err?.userMessage) return err.userMessage;
  const detail = err?.response?.data?.detail;
  return typeof detail === 'string' ? detail : fallback;
}

const EMPTY = { name: '', description: '', config: '{}' };

export default function AdminTemplatesSb() {
  const { user, logout } = useAuth();
  const { t } = useLanguage();
  const isAdmin = user?.role === 'ADMIN';
  const currentUserId = String(user?.id || '');

  const [templates, setTemplates] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [search, setSearch] = useState('');
  const [ownership, setOwnership] = useState('ALL');
  const [modal, setModal] = useState(null); // {id?}
  const [form, setForm] = useState(EMPTY);
  const [modalError, setModalError] = useState('');
  const [saving, setSaving] = useState(false);
  const [deleteBusyId, setDeleteBusyId] = useState('');

  const canManage = (tmpl) => isAdmin || String(tmpl?.created_by_id || '') === currentUserId;

  const load = async () => {
    setLoading(true);
    try {
      const { data } = await adminApi.examTemplates();
      setTemplates(data || []);
      setError('');
    } catch (err) {
      setError(resolveError(err, t?.('admin_templates_load_error') || 'Could not load templates.'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void load(); }, []);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return templates
      .filter((tmpl) => {
        const owned = String(tmpl?.created_by_id || '') === currentUserId;
        if (ownership === 'MINE' && !owned) return false;
        if (ownership === 'READ_ONLY' && canManage(tmpl)) return false;
        if (!q) return true;
        return [tmpl.name, tmpl.description]
          .some((v) => String(v || '').toLowerCase().includes(q));
      })
      .sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
    // canManage/currentUserId/isAdmin don't change in render scope
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [templates, search, ownership]);

  const openCreate = () => {
    setForm(EMPTY);
    setModalError('');
    setModal({});
  };

  const openEdit = (tmpl) => {
    setForm({
      name: tmpl.name || '',
      description: tmpl.description || '',
      config: typeof tmpl.config === 'string' ? tmpl.config : JSON.stringify(tmpl.config || {}, null, 2),
    });
    setModalError('');
    setModal({ id: tmpl.id });
  };

  const close = () => { if (!saving) setModal(null); };

  async function save(e) {
    e.preventDefault();
    setModalError('');
    const name = form.name.trim();
    if (!name) {
      setModalError(t?.('admin_templates_name_required') || 'Name is required.');
      return;
    }
    let config;
    try {
      config = JSON.parse(form.config || '{}');
    } catch {
      setModalError(t?.('admin_templates_config_invalid') || 'Config must be valid JSON.');
      return;
    }
    const payload = { name, description: form.description.trim(), config };
    setSaving(true);
    try {
      if (modal?.id) {
        await adminApi.updateExamTemplate(modal.id, payload);
        setNotice(t?.('admin_templates_updated') || 'Template updated.');
      } else {
        await adminApi.createExamTemplate(payload);
        setNotice(t?.('admin_templates_created') || 'Template created.');
      }
      setModal(null);
      await load();
    } catch (err) {
      setModalError(resolveError(err, t?.('admin_templates_save_failed') || 'Could not save template.'));
    } finally {
      setSaving(false);
    }
  }

  async function remove(tmpl) {
    if (!window.confirm(`${t?.('admin_templates_delete_confirm') || 'Delete this template?'} — ${tmpl.name}`)) return;
    setDeleteBusyId(tmpl.id);
    try {
      await adminApi.deleteExamTemplate(tmpl.id);
      setNotice(t?.('admin_templates_deleted') || 'Template deleted.');
      await load();
    } catch (err) {
      setError(resolveError(err, t?.('admin_templates_delete_failed') || 'Could not delete.'));
    } finally {
      setDeleteBusyId('');
    }
  }

  const ownCount = templates.filter((x) => String(x?.created_by_id || '') === currentUserId).length;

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
        eyebrow={t?.('admin_templates_title') || 'Exam templates'}
        title={`${templates.length} total`}
        stats={[
          { label: 'Mine', value: ownCount },
          { label: 'Shared', value: templates.length - ownCount },
        ]}
        actions={<Button onClick={openCreate}>{t?.('admin_templates_new') || 'New template'}</Button>}
      />

      <div className="sb-admintmpl__toolbar">
        <PillInput
          label={t?.('search') || 'Search'}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={t?.('admin_templates_search_placeholder') || 'Name or description…'}
          type="search"
        />
        <Segmented
          ariaLabel="Ownership filter"
          value={ownership}
          onChange={setOwnership}
          options={[
            { value: 'ALL',       label: 'All' },
            { value: 'MINE',      label: 'Mine',     count: ownCount },
            { value: 'READ_ONLY', label: 'Read-only', count: templates.length - ownCount },
          ]}
        />
      </div>

      {error ? (
        <div className="sb-admintmpl__alert sb-admintmpl__alert--error" role="alert">
          <span>{error}</span>
          <Button variant="ghost" size="sm" onClick={() => void load()}>{t?.('retry') || 'Retry'}</Button>
        </div>
      ) : null}
      {notice ? <div className="sb-admintmpl__alert sb-admintmpl__alert--ok" role="status">{notice}</div> : null}

      {loading ? (
        <p className="sb-admintmpl__hint">{t?.('admin_templates_loading') || 'Loading…'}</p>
      ) : filtered.length === 0 ? (
        <section className="sb-admintmpl__empty">
          <h3>{t?.('admin_templates_none') || 'No templates yet.'}</h3>
          <Button onClick={openCreate}>{t?.('admin_templates_new') || 'New template'}</Button>
        </section>
      ) : (
        <motion.div initial="hidden" animate="visible" variants={landCards}>
          <Table>
            <thead>
              <tr>
                <th>{t?.('name') || 'Name'}</th>
                <th>{t?.('description') || 'Description'}</th>
                <th>{t?.('admin_templates_ownership') || 'Ownership'}</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((tmpl) => (
                <tr key={tmpl.id}>
                  <td><span className="sb-admintmpl__name">{tmpl.name}</span></td>
                  <td className="sb-table__muted">{tmpl.description || '—'}</td>
                  <td>
                    {canManage(tmpl) ? (
                      <span className="sb-table__badge sb-table__badge--good">
                        {String(tmpl?.created_by_id || '') === currentUserId ? 'mine' : 'admin'}
                      </span>
                    ) : (
                      <span className="sb-table__badge">read-only</span>
                    )}
                  </td>
                  <td>
                    <div className="sb-admintmpl__row-actions">
                      {canManage(tmpl) ? (
                        <>
                          <Button variant="ghost" size="sm" onClick={() => openEdit(tmpl)}>{t?.('edit') || 'Edit'}</Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            disabled={deleteBusyId === tmpl.id}
                            onClick={() => void remove(tmpl)}
                          >
                            {t?.('delete') || 'Delete'}
                          </Button>
                        </>
                      ) : null}
                    </div>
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
        title={modal?.id ? (t?.('admin_templates_edit') || 'Edit template') : (t?.('admin_templates_new') || 'New template')}
        subtitle={t?.('admin_templates_modal_sub') || 'Reusable settings bundle.'}
        width="560px"
        footer={
          <>
            <Button variant="ghost" onClick={close} disabled={saving}>{t?.('cancel') || 'Cancel'}</Button>
            <Button onClick={save} disabled={saving}>
              {saving ? (t?.('saving') || 'Saving…') : (t?.('save') || 'Save')}
            </Button>
          </>
        }
      >
        <form onSubmit={save} className="sb-admintmpl__form">
          {modalError ? <p className="sb-admintmpl__alert sb-admintmpl__alert--error" role="alert">{modalError}</p> : null}
          <PillInput
            label={t?.('name') || 'Name'}
            value={form.name}
            onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
            required
            disabled={saving}
          />
          <PillInput
            label={t?.('description') || 'Description'}
            value={form.description}
            onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
            disabled={saving}
          />
          <label className="sb-admintmpl__textarea-label">
            <span>{t?.('admin_templates_config_json') || 'Config (JSON)'}</span>
            <textarea
              className="sb-admintmpl__textarea"
              value={form.config}
              onChange={(e) => setForm((f) => ({ ...f, config: e.target.value }))}
              rows={10}
              spellCheck={false}
              disabled={saving}
            />
          </label>
        </form>
      </Modal>
    </AppShell>
  );
}
