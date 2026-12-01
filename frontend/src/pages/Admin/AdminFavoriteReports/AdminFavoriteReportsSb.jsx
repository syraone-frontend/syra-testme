// SyraOne Admin Favourite Reports (DESIGN.md Stage 4b cont). Personal
// bookmark list (title + link) stored via adminApi.getMyPreference /
// updateMyPreference. Modal add, table list, inline remove.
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
import Segmented from '../../../design/components/Segmented';
import IconButton from '../../../design/components/IconButton';
import Modal from '../../../design/components/Modal';
import {
  ADMIN_DOCK_ITEMS,
  ADMIN_TOPBAR_TABS,
} from '../../../design/shell/adminNav';
import { landCards } from '../../../design/motion';
import './AdminFavoriteReportsSb.css';

const SUPPORTED_PREFIXES = [
  '/admin/dashboard', '/admin/tests', '/admin/exams', '/admin/new',
  '/admin/attempts', '/admin/videos', '/admin/attempt-analysis',
  '/admin/candidates', '/admin/reports', '/admin/report-builder',
  '/admin/predefined-reports', '/admin/favorite-reports',
  '/admin/audit-log', '/admin/settings', '/admin/subscribers',
  '/admin/integrations', '/admin/maintenance', '/admin/users',
  '/admin/user-groups', '/admin/roles', '/admin/sessions',
  '/admin/templates', '/admin/question-pools', '/admin/courses',
  '/admin/surveys', '/admin/grading-scales', '/admin/categories',
  '/admin/certificates', '/admin/schedules',
];
const SUPPORTED_EXACT = new Set(['/admin']);

const isSupported = (v) =>
  SUPPORTED_EXACT.has(v) || SUPPORTED_PREFIXES.some((p) => v === p || v.startsWith(`${p}/`));

const parseJsonArray = (raw) => {
  if (!raw) return [];
  try { const p = JSON.parse(raw); return Array.isArray(p) ? p : []; } catch { return []; }
};

const normalize = (entries) =>
  (Array.isArray(entries) ? entries : [])
    .map((e) => {
      const title = String(e?.title || '').trim();
      const link  = String(e?.link || '').trim();
      if (!title || !link) return null;
      const isExt = /^https?:\/\//i.test(link);
      const isInt = link.startsWith('/');
      if (!isExt && !isInt) return null;
      return { title, link, isBroken: isInt && !isSupported(link) };
    })
    .filter(Boolean);

const serialize = (entries) => entries.map(({ title, link }) => ({ title, link }));

const isValidLink = (v) => {
  const t = String(v || '').trim();
  return /^https?:\/\//i.test(t) || (t.startsWith('/') && isSupported(t));
};

export default function AdminFavoriteReportsSb() {
  const navigate = useNavigate();
  const { t } = useLanguage();
  const { user, logout } = useAuth();
  const [favs, setFavs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [search, setSearch] = useState('');
  const [kind, setKind] = useState('ALL');
  const [modalOpen, setModalOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [link, setLink] = useState('');
  const [modalError, setModalError] = useState('');
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [removingIdx, setRemovingIdx] = useState(null);

  const storageKey = `favorite_reports:${user?.id || 'anonymous'}`;

  const load = async () => {
    setLoading(true);
    setLoadError('');
    try {
      const { data } = await adminApi.getMyPreference('favorite_reports');
      const stored = normalize(data?.value);
      if (stored.length) { setFavs(stored); return; }
      const legacy = normalize(parseJsonArray(localStorage.getItem(storageKey)));
      if (legacy.length) {
        await adminApi.updateMyPreference('favorite_reports', serialize(legacy));
        localStorage.removeItem(storageKey);
        setFavs(legacy);
        return;
      }
      setFavs([]);
    } catch {
      setFavs([]);
      setLoadError(t?.('admin_fav_reports_failed_load') || 'Could not load favourites.');
    } finally { setLoading(false); }
  };

  useEffect(() => { void load(); }, [storageKey]);

  async function persist(next) {
    setSaving(true);
    setError('');
    setNotice('');
    try {
      await adminApi.updateMyPreference('favorite_reports', serialize(next));
      setFavs(next);
      return true;
    } catch (err) {
      setError(err?.response?.data?.detail || 'Save failed.');
      return false;
    } finally { setSaving(false); }
  }

  async function addFavorite(e) {
    e?.preventDefault?.();
    setModalError('');
    const titleTrim = title.trim();
    const linkTrim = link.trim();
    if (!titleTrim) { setModalError('Title is required.'); return; }
    if (!isValidLink(linkTrim)) { setModalError('Link must be an http(s)// URL or a known /admin/… path.'); return; }
    if (favs.some((f) => f.link === linkTrim)) { setModalError('Already in your favourites.'); return; }
    const next = [...favs, { title: titleTrim, link: linkTrim, isBroken: false }];
    if (await persist(next)) {
      setTitle(''); setLink('');
      setModalOpen(false);
      setNotice('Added to favourites.');
    }
  }

  async function removeAt(idx) {
    if (removingIdx !== idx) { setRemovingIdx(idx); return; }
    const next = favs.filter((_, i) => i !== idx);
    if (await persist(next)) {
      setRemovingIdx(null);
      setNotice('Removed.');
    }
  }

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return favs
      .map((f, idx) => ({ ...f, idx }))
      .filter((f) => {
        const isExt = /^https?:\/\//i.test(f.link);
        if (kind === 'INTERNAL' && isExt) return false;
        if (kind === 'EXTERNAL' && !isExt) return false;
        if (q && ![f.title, f.link].some((v) => String(v).toLowerCase().includes(q))) return false;
        return true;
      });
  }, [favs, search, kind]);

  const internalCount = favs.filter((f) => f.link.startsWith('/')).length;
  const externalCount = favs.length - internalCount;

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
        eyebrow={t?.('admin_fav_reports_title') || 'Favourite reports'}
        title={`${favs.length} ${favs.length === 1 ? 'bookmark' : 'bookmarks'}`}
        stats={[
          { label: 'Internal', value: internalCount },
          { label: 'External', value: externalCount },
        ]}
        actions={<Button onClick={() => { setTitle(''); setLink(''); setModalError(''); setModalOpen(true); }}>{t?.('admin_fav_reports_add') || 'Add bookmark'}</Button>}
      />

      <div className="sb-adminfav__toolbar">
        <PillInput
          label={t?.('search') || 'Search'}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={t?.('admin_fav_reports_search') || 'Title or link…'}
          type="search"
        />
        <Segmented
          ariaLabel="Bookmark kind"
          value={kind}
          onChange={setKind}
          options={[
            { value: 'ALL',      label: 'All' },
            { value: 'INTERNAL', label: 'Internal' },
            { value: 'EXTERNAL', label: 'External' },
          ]}
        />
      </div>

      {loadError ? <div className="sb-adminfav__alert sb-adminfav__alert--error">{loadError}</div> : null}
      {error ? <div className="sb-adminfav__alert sb-adminfav__alert--error">{error}</div> : null}
      {notice ? <div className="sb-adminfav__alert sb-adminfav__alert--ok">{notice}</div> : null}

      {loading ? (
        <p className="sb-adminfav__hint">Loading…</p>
      ) : filtered.length === 0 ? (
        <section className="sb-adminfav__empty">
          <h3>{favs.length === 0 ? 'No bookmarks yet.' : 'No bookmarks match.'}</h3>
          {favs.length === 0 ? <Button onClick={() => setModalOpen(true)}>Add your first</Button> : null}
        </section>
      ) : (
        <motion.div initial="hidden" animate="visible" variants={landCards}>
          <Table>
            <thead>
              <tr>
                <th>Title</th>
                <th>Link</th>
                <th></th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((f) => {
                const isExt = /^https?:\/\//i.test(f.link);
                return (
                  <tr key={`${f.idx}-${f.link}`}>
                    <td><span className="sb-adminfav__title">{f.title}</span></td>
                    <td className="sb-table__muted">
                      <span className="sb-adminfav__link">{f.link}</span>
                      {f.isBroken ? <span className="sb-table__badge sb-table__badge--bad">unknown path</span> : null}
                    </td>
                    <td>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => (isExt ? window.open(f.link, '_blank', 'noopener') : navigate(f.link))}
                        disabled={f.isBroken}
                      >
                        {isExt ? 'Open' : 'Visit'}
                      </Button>
                    </td>
                    <td>
                      <Button
                        variant={removingIdx === f.idx ? 'danger' : 'ghost'}
                        size="sm"
                        disabled={saving}
                        onClick={() => void removeAt(f.idx)}
                      >
                        {removingIdx === f.idx ? 'Confirm remove' : 'Remove'}
                      </Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
        </motion.div>
      )}

      <Modal
        open={modalOpen}
        onClose={() => !saving && setModalOpen(false)}
        title="New favourite"
        subtitle="Any http(s) URL or a /admin/… route."
        width="480px"
        footer={
          <>
            <Button variant="ghost" onClick={() => setModalOpen(false)} disabled={saving}>Cancel</Button>
            <Button onClick={addFavorite} disabled={saving}>{saving ? 'Saving…' : 'Add'}</Button>
          </>
        }
      >
        <form onSubmit={addFavorite} className="sb-adminfav__form">
          {modalError ? <p className="sb-adminfav__alert sb-adminfav__alert--error">{modalError}</p> : null}
          <PillInput label="Title" value={title} onChange={(e) => setTitle(e.target.value)} required disabled={saving} />
          <PillInput label="Link"  value={link}  onChange={(e) => setLink(e.target.value)}  required disabled={saving} placeholder="/admin/reports OR https://…" />
        </form>
      </Modal>
    </AppShell>
  );
}
