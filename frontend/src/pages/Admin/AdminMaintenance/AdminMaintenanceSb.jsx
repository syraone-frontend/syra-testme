// SyraOne Admin Maintenance (DESIGN.md Stage 4b cont). Mode selector
// (off / read-only / down) with tone-coded preview and a banner
// override. Reuses adminApi.settings + updateSetting('maintenance_mode')
// + updateSetting('maintenance_banner') unchanged.
import { useEffect, useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import { adminApi } from '../../../services/admin.service';
import useAuth from '../../../hooks/useAuth';
import useLanguage from '../../../hooks/useLanguage';
import AppShell from '../../../design/shell/AppShell';
import Dock from '../../../design/shell/Dock';
import TopBar from '../../../design/shell/TopBar';
import PageHead from '../../../design/shell/PageHead';
import Card from '../../../design/components/Card';
import Button from '../../../design/components/Button';
import Segmented from '../../../design/components/Segmented';
import PillInput from '../../../design/components/PillInput';
import IconButton from '../../../design/components/IconButton';
import {
  ADMIN_DOCK_ITEMS,
  ADMIN_TOPBAR_TABS,
} from '../../../design/shell/adminNav';
import { landCards } from '../../../design/motion';
import './AdminMaintenanceSb.css';

const MODE_TONES = { off: 'pine', 'read-only': 'butter', down: 'tomato' };

export default function AdminMaintenanceSb() {
  const { logout } = useAuth();
  const { t } = useLanguage();

  const [mode, setMode] = useState('off');
  const [banner, setBanner] = useState('');
  const [baseline, setBaseline] = useState({ mode: 'off', banner: '' });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  const MODES = useMemo(() => [
    {
      value: 'off',
      label: t?.('admin_maint_mode_off') || 'Off',
      audience: t?.('admin_maint_mode_off_audience') || 'Everyone.',
      impact: t?.('admin_maint_mode_off_impact') || 'Platform fully available.',
      defaultBanner: '',
    },
    {
      value: 'read-only',
      label: t?.('admin_maint_mode_readonly') || 'Read-only',
      audience: t?.('admin_maint_mode_readonly_audience') || 'Learners read, admins work.',
      impact: t?.('admin_maint_mode_readonly_impact') || 'No writes from learner surfaces.',
      defaultBanner: t?.('admin_maint_banner_readonly_default') || 'Platform is temporarily in read-only mode.',
    },
    {
      value: 'down',
      label: t?.('admin_maint_mode_down') || 'Down',
      audience: t?.('admin_maint_mode_down_audience') || 'Admins only.',
      impact: t?.('admin_maint_mode_down_impact') || 'Non-admins see a maintenance page.',
      defaultBanner: t?.('admin_maint_banner_down_default') || 'Platform is down for maintenance.',
    },
  ], [t]);

  const modeMeta = MODES.find((m) => m.value === mode) || MODES[0];
  const trimmedBanner = banner.trim();
  const effectiveBanner = trimmedBanner || modeMeta.defaultBanner;
  const dirty = mode !== baseline.mode || banner !== baseline.banner;

  const load = async () => {
    setLoading(true);
    try {
      const { data } = await adminApi.settings();
      const items = data || [];
      const m = items.find((s) => s.key === 'maintenance_mode')?.value || 'off';
      const b = items.find((s) => s.key === 'maintenance_banner')?.value || '';
      setMode(m);
      setBanner(b);
      setBaseline({ mode: m, banner: b });
      setError('');
    } catch {
      setError(t?.('admin_maint_load_error') || 'Could not load maintenance state.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void load(); }, []);

  async function save() {
    setSaving(true);
    setError('');
    setNotice('');
    try {
      await adminApi.updateSetting('maintenance_mode', mode);
      await adminApi.updateSetting('maintenance_banner', trimmedBanner);
      setBaseline({ mode, banner: trimmedBanner });
      setBanner(trimmedBanner);
      setNotice(t?.('admin_maint_saved') || 'Maintenance settings saved.');
    } catch (err) {
      setError(err?.response?.data?.detail || t?.('admin_maint_save_failed') || 'Save failed.');
    } finally {
      setSaving(false);
    }
  }

  function revert() {
    setMode(baseline.mode);
    setBanner(baseline.banner);
    setNotice('');
    setError('');
  }

  const tone = MODE_TONES[mode] || 'pine';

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
        eyebrow={t?.('admin_maint_title') || 'Maintenance mode'}
        title={modeMeta.label}
        stats={[{ label: 'Current', value: baseline.mode }]}
        actions={
          <>
            <Button variant="ghost" onClick={revert} disabled={!dirty || saving}>
              {t?.('revert') || 'Revert'}
            </Button>
            <Button onClick={save} disabled={!dirty || saving}>
              {saving ? (t?.('saving') || 'Saving…') : (t?.('save') || 'Save')}
            </Button>
          </>
        }
      />

      {error ? (
        <div className="sb-adminmaint__alert sb-adminmaint__alert--error" role="alert">
          <span>{error}</span>
          <Button variant="ghost" size="sm" onClick={() => void load()}>{t?.('retry') || 'Retry'}</Button>
        </div>
      ) : null}
      {notice ? <div className="sb-adminmaint__alert sb-adminmaint__alert--ok" role="status">{notice}</div> : null}

      {loading ? (
        <p className="sb-adminmaint__hint">{t?.('admin_maint_loading') || 'Loading…'}</p>
      ) : (
        <motion.div initial="hidden" animate="visible" variants={landCards}>
          <Card className="sb-adminmaint__card">
            <Card.Head
              title={t?.('admin_maint_mode') || 'Mode'}
              subtitle={t?.('admin_maint_mode_sub') || 'Pick how the platform should behave.'}
            />
            <Segmented
              value={mode}
              onChange={setMode}
              options={MODES.map((m) => ({ value: m.value, label: m.label }))}
              ariaLabel="Maintenance mode"
            />
            <div className={`sb-adminmaint__meta sb-adminmaint__meta--${tone}`}>
              <div>
                <span className="sb-adminmaint__meta-label">Audience</span>
                <span className="sb-adminmaint__meta-value">{modeMeta.audience}</span>
              </div>
              <div>
                <span className="sb-adminmaint__meta-label">Impact</span>
                <span className="sb-adminmaint__meta-value">{modeMeta.impact}</span>
              </div>
            </div>
          </Card>

          <Card className="sb-adminmaint__card">
            <Card.Head
              title={t?.('admin_maint_banner') || 'Banner'}
              subtitle={t?.('admin_maint_banner_sub') || 'Shown across the platform while non-off modes are on.'}
            />
            <PillInput
              label={t?.('admin_maint_banner_custom') || 'Custom banner (optional)'}
              value={banner}
              onChange={(e) => setBanner(e.target.value)}
              placeholder={modeMeta.defaultBanner || 'Add a short message…'}
              disabled={saving}
            />
            {effectiveBanner ? (
              <div className={`sb-adminmaint__preview sb-adminmaint__preview--${tone}`}>
                {effectiveBanner}
              </div>
            ) : (
              <p className="sb-adminmaint__hint-text">
                {t?.('admin_maint_no_banner_shown') || 'No banner will be shown in this mode.'}
              </p>
            )}
          </Card>
        </motion.div>
      )}
    </AppShell>
  );
}
