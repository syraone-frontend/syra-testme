// SyraOne Admin Grading Scales (DESIGN.md Stage 4b cont). List + Modal
// create/edit with per-band editor (label + min/max score). Keeps the
// full band validation rules from legacy intact. Reuses adminApi
// gradingScales / create / update / delete unchanged.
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
import {
  ADMIN_DOCK_ITEMS,
  ADMIN_TOPBAR_TABS,
} from '../../../design/shell/adminNav';
import { landCards } from '../../../design/motion';
import './AdminGradingScalesSb.css';

const EMPTY_BAND = { label: '', min_score: 0, max_score: 100 };
const BAND_TONES = ['pine', 'butter', 'tomato', 'ink', 'muted', 'faint'];

const normalizeScale = (scale) => ({
  ...scale,
  bands: Array.isArray(scale?.bands)
    ? scale.bands
    : Array.isArray(scale?.labels)
      ? scale.labels
      : [],
});

function resolveError(err, fallback) {
  if (err?.userMessage) return err.userMessage;
  const detail = err?.response?.data?.detail;
  return typeof detail === 'string' ? detail : fallback;
}

function validateBands(bands, t) {
  if (bands.length === 0) return t?.('admin_grading_add_at_least_one_band') || 'Add at least one band.';
  const seen = new Set();
  for (let i = 0; i < bands.length; i += 1) {
    const b = bands[i];
    const pos = i + 1;
    const label = String(b.label || '').trim();
    if (!label) return `Band ${pos}: label is required.`;
    const key = label.toLowerCase();
    if (seen.has(key)) return 'Band labels must be unique.';
    seen.add(key);
    if (!Number.isFinite(Number(b.min_score)) || !Number.isFinite(Number(b.max_score))) {
      return `Band ${pos}: scores must be numeric.`;
    }
    const min = Number(b.min_score);
    const max = Number(b.max_score);
    if (min < 0 || min > 100 || max < 0 || max > 100) {
      return `Band ${pos}: scores must be 0 - 100.`;
    }
    if (min > max) return `Band ${pos}: min exceeds max.`;
  }
  const ordered = bands
    .map((b) => ({ min: Number(b.min_score), max: Number(b.max_score) }))
    .sort((a, b) => a.min - b.min || a.max - b.max);
  for (let i = 1; i < ordered.length; i += 1) {
    if (ordered[i].min <= ordered[i - 1].max) return 'Bands overlap.';
  }
  return '';
}

export default function AdminGradingScalesSb() {
  const { user, logout } = useAuth();
  const { t } = useLanguage();
  const isAdmin = user?.role === 'ADMIN';

  const [scales, setScales] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [search, setSearch] = useState('');
  const [modal, setModal] = useState(null); // { id? }
  const [name, setName] = useState('');
  const [bands, setBands] = useState([{ ...EMPTY_BAND }]);
  const [modalError, setModalError] = useState('');
  const [saving, setSaving] = useState(false);
  const [deleteBusyId, setDeleteBusyId] = useState('');

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      const { data } = await adminApi.gradingScales();
      setScales((data || []).map(normalizeScale));
    } catch (err) {
      setScales([]);
      setError(resolveError(err, t?.('admin_grading_load_error') || 'Could not load grading scales.'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void load(); }, []);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return scales
      .filter((s) => !q || String(s.name || '').toLowerCase().includes(q))
      .sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
  }, [scales, search]);

  const openCreate = () => {
    setName('');
    setBands([{ ...EMPTY_BAND }]);
    setModalError('');
    setModal({});
  };

  const openEdit = (scale) => {
    setName(scale.name || '');
    setBands((scale.bands || []).map((b) => ({
      label: b.label || '',
      min_score: Number(b.min_score ?? 0),
      max_score: Number(b.max_score ?? 100),
    })));
    setModalError('');
    setModal({ id: scale.id });
  };

  const close = () => { if (!saving) setModal(null); };

  const updateBand = (idx, patch) =>
    setBands((bs) => bs.map((b, i) => (i === idx ? { ...b, ...patch } : b)));
  const addBand = () => setBands((bs) => [...bs, { ...EMPTY_BAND }]);
  const removeBand = (idx) => setBands((bs) => bs.filter((_, i) => i !== idx));

  async function save(e) {
    e.preventDefault();
    setModalError('');
    const trimmedName = name.trim();
    if (!trimmedName) {
      setModalError(t?.('admin_grading_name_required') || 'Name is required.');
      return;
    }
    const bandError = validateBands(bands, t);
    if (bandError) {
      setModalError(bandError);
      return;
    }
    const payload = {
      name: trimmedName,
      bands: bands.map((b) => ({
        label: String(b.label || '').trim(),
        min_score: Number(b.min_score),
        max_score: Number(b.max_score),
      })),
    };
    setSaving(true);
    try {
      if (modal?.id) {
        await adminApi.updateGradingScale(modal.id, payload);
        setNotice(t?.('admin_grading_updated') || 'Scale updated.');
      } else {
        await adminApi.createGradingScale(payload);
        setNotice(t?.('admin_grading_created') || 'Scale created.');
      }
      setModal(null);
      await load();
    } catch (err) {
      setModalError(resolveError(err, t?.('admin_grading_save_failed') || 'Could not save scale.'));
    } finally {
      setSaving(false);
    }
  }

  async function remove(scale) {
    if (!window.confirm(`${t?.('admin_grading_delete_confirm') || 'Delete this scale?'} — ${scale.name}`)) return;
    setDeleteBusyId(scale.id);
    try {
      await adminApi.deleteGradingScale(scale.id);
      setNotice(t?.('admin_grading_deleted') || 'Scale deleted.');
      await load();
    } catch (err) {
      setError(resolveError(err, t?.('admin_grading_delete_failed') || 'Could not delete.'));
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
        eyebrow={t?.('admin_grading_title') || 'Grading scales'}
        title={`${scales.length} total`}
        actions={isAdmin ? <Button onClick={openCreate}>{t?.('admin_grading_new') || 'New scale'}</Button> : null}
      />

      <div className="sb-adminscales__toolbar">
        <PillInput
          label={t?.('search') || 'Search'}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={t?.('admin_grading_search_placeholder') || 'Scale name…'}
          type="search"
        />
      </div>

      {error ? (
        <div className="sb-adminscales__alert sb-adminscales__alert--error" role="alert">
          <span>{error}</span>
          <Button variant="ghost" size="sm" onClick={() => void load()}>{t?.('retry') || 'Retry'}</Button>
        </div>
      ) : null}
      {notice ? <div className="sb-adminscales__alert sb-adminscales__alert--ok" role="status">{notice}</div> : null}

      {loading ? (
        <p className="sb-adminscales__hint">{t?.('admin_grading_loading') || 'Loading…'}</p>
      ) : filtered.length === 0 ? (
        <section className="sb-adminscales__empty">
          <h3>{t?.('admin_grading_none') || 'No grading scales yet.'}</h3>
          {isAdmin ? <Button onClick={openCreate}>{t?.('admin_grading_new') || 'New scale'}</Button> : null}
        </section>
      ) : (
        <motion.div initial="hidden" animate="visible" variants={landCards}>
          <Table>
            <thead>
              <tr>
                <th>{t?.('name') || 'Name'}</th>
                <th>{t?.('admin_grading_bands') || 'Bands'}</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((scale) => (
                <tr key={scale.id}>
                  <td><span className="sb-adminscales__name">{scale.name}</span></td>
                  <td>
                    <div className="sb-adminscales__band-row">
                      {(scale.bands || []).map((b, i) => (
                        <span
                          key={i}
                          className={`sb-adminscales__band sb-adminscales__band--${BAND_TONES[i % BAND_TONES.length]}`}
                          title={`${b.min_score}–${b.max_score}`}
                        >
                          {b.label} <span className="sb-adminscales__band-range">({b.min_score}–{b.max_score})</span>
                        </span>
                      ))}
                    </div>
                  </td>
                  <td>
                    {isAdmin ? (
                      <div className="sb-adminscales__row-actions">
                        <Button variant="ghost" size="sm" onClick={() => openEdit(scale)}>{t?.('edit') || 'Edit'}</Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={deleteBusyId === scale.id}
                          onClick={() => void remove(scale)}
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
        title={modal?.id ? (t?.('admin_grading_edit') || 'Edit scale') : (t?.('admin_grading_new') || 'New scale')}
        subtitle={t?.('admin_grading_modal_sub') || 'Bands must be non-overlapping and within 0–100.'}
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
        <form onSubmit={save} className="sb-adminscales__form">
          {modalError ? <p className="sb-adminscales__alert sb-adminscales__alert--error" role="alert">{modalError}</p> : null}
          <PillInput
            label={t?.('name') || 'Name'}
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
            disabled={saving}
          />
          <div className="sb-adminscales__bands">
            <div className="sb-adminscales__bands-head">
              <span>{t?.('admin_grading_bands') || 'Bands'}</span>
              <Button variant="ghost" size="sm" onClick={addBand} disabled={saving}>
                {t?.('admin_grading_add_band') || '+ Add band'}
              </Button>
            </div>
            {bands.map((b, i) => (
              <div key={i} className="sb-adminscales__band-row-edit">
                <PillInput
                  label={`${t?.('admin_grading_band') || 'Band'} ${i + 1}`}
                  value={b.label}
                  onChange={(e) => updateBand(i, { label: e.target.value })}
                  disabled={saving}
                  placeholder="Pass / Fail / A / B…"
                />
                <PillInput
                  label={t?.('admin_grading_min') || 'Min'}
                  type="number"
                  min={0}
                  max={100}
                  value={b.min_score}
                  onChange={(e) => updateBand(i, { min_score: e.target.value })}
                  disabled={saving}
                />
                <PillInput
                  label={t?.('admin_grading_max') || 'Max'}
                  type="number"
                  min={0}
                  max={100}
                  value={b.max_score}
                  onChange={(e) => updateBand(i, { max_score: e.target.value })}
                  disabled={saving}
                />
                <button
                  type="button"
                  className="sb-adminscales__band-remove"
                  onClick={() => removeBand(i)}
                  disabled={saving || bands.length === 1}
                  aria-label={t?.('admin_grading_remove_band') || 'Remove band'}
                >
                  ✕
                </button>
              </div>
            ))}
          </div>
        </form>
      </Modal>
    </AppShell>
  );
}
