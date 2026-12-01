// SyraOne Admin Settings (DESIGN.md Stage 4b cont). System links + the
// allow_signup toggle + a Table of unmanaged settings with inline edit.
// Reuses adminApi.settings + updateSetting unchanged.
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import { adminApi } from '../../../services/admin.service';
import useAuth from '../../../hooks/useAuth';
import useLanguage from '../../../hooks/useLanguage';
import AppShell from '../../../design/shell/AppShell';
import Dock from '../../../design/shell/Dock';
import TopBar from '../../../design/shell/TopBar';
import PageHead from '../../../design/shell/PageHead';
import Card from '../../../design/components/Card';
import Table from '../../../design/components/Table';
import Button from '../../../design/components/Button';
import Segmented from '../../../design/components/Segmented';
import PillInput from '../../../design/components/PillInput';
import IconButton from '../../../design/components/IconButton';
import {
  ADMIN_DOCK_ITEMS,
  ADMIN_TOPBAR_TABS,
} from '../../../design/shell/adminNav';
import { landCards } from '../../../design/motion';
import './AdminSettingsSb.css';

const MANAGED = new Set([
  'allow_signup',
  'maintenance_mode',
  'maintenance_banner',
  'integrations_config',
  'subscribers',
  'permissions_config',
]);

export default function AdminSettingsSb() {
  const { logout } = useAuth();
  const { t } = useLanguage();

  const [settings, setSettings] = useState([]);
  const [edits, setEdits] = useState({});
  const [loading, setLoading] = useState(true);
  const [savingKey, setSavingKey] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [signupAllowed, setSignupAllowed] = useState(false);
  const [savedSignup, setSavedSignup] = useState(false);
  const [signupSaving, setSignupSaving] = useState(false);

  const SYSTEM_LINKS = [
    { to: '/admin/maintenance', title: t?.('admin_settings_link_maintenance') || 'Maintenance mode',   sub: 'Put the platform in read-only or down.' },
    { to: '/admin/integrations', title: t?.('admin_settings_link_integrations') || 'Integrations',     sub: 'Outbound connectors + webhooks.' },
    { to: '/admin/subscribers',  title: t?.('admin_settings_link_subscribers') || 'Subscribers',       sub: 'Email recipients for broadcasts.' },
    { to: '/admin/roles',        title: t?.('admin_settings_link_roles') || 'Roles & permissions',    sub: 'Who can see and do what.' },
    { to: '/admin/audit-log',    title: t?.('admin_settings_link_audit') || 'Audit log',               sub: 'Who did what, when.' },
  ];

  const load = async () => {
    setLoading(true);
    try {
      const { data } = await adminApi.settings();
      const list = data || [];
      setSettings(list);
      const signup = list.find((s) => s.key === 'allow_signup');
      const allowed = String(signup?.value || 'false') === 'true';
      setSignupAllowed(allowed);
      setSavedSignup(allowed);
      setEdits({});
      setError('');
    } catch (err) {
      setError(err?.response?.data?.detail || t?.('admin_settings_load_failed') || 'Could not load settings.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void load(); }, []);

  async function saveOne(key) {
    setSavingKey(key);
    setError('');
    setNotice('');
    try {
      await adminApi.updateSetting(key, edits[key] ?? '');
      setSettings((list) => list.map((s) => (s.key === key ? { ...s, value: edits[key] } : s)));
      setEdits((e) => { const next = { ...e }; delete next[key]; return next; });
      setNotice(`Saved ${key}.`);
    } catch (err) {
      setError(err?.response?.data?.detail || `Save failed for ${key}.`);
    } finally {
      setSavingKey('');
    }
  }

  async function saveSignup(next) {
    setSignupSaving(true);
    setError('');
    setNotice('');
    try {
      await adminApi.updateSetting('allow_signup', next ? 'true' : 'false');
      setSignupAllowed(next);
      setSavedSignup(next);
      setNotice(next ? 'Public sign-up enabled.' : 'Public sign-up disabled.');
    } catch (err) {
      setError(err?.response?.data?.detail || 'Sign-up toggle failed.');
      setSignupAllowed(savedSignup);
    } finally {
      setSignupSaving(false);
    }
  }

  const unmanaged = useMemo(
    () => settings.filter((s) => !MANAGED.has(s.key)),
    [settings],
  );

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
        eyebrow={t?.('admin_settings_title') || 'Settings'}
        title={`${settings.length} entries`}
        stats={[
          { label: 'Signup', value: savedSignup ? 'open' : 'closed' },
          { label: 'Unmanaged', value: unmanaged.length },
        ]}
      />

      {error ? (
        <div className="sb-adminset__alert sb-adminset__alert--error" role="alert">
          <span>{error}</span>
          <Button variant="ghost" size="sm" onClick={() => void load()}>{t?.('retry') || 'Retry'}</Button>
        </div>
      ) : null}
      {notice ? <div className="sb-adminset__alert sb-adminset__alert--ok" role="status">{notice}</div> : null}

      <motion.div initial="hidden" animate="visible" variants={landCards}>
        <Card className="sb-adminset__card">
          <Card.Head
            title={t?.('admin_settings_signup') || 'Public sign-up'}
            subtitle={t?.('admin_settings_signup_sub') || 'When enabled anyone can register at /signup.'}
          />
          <Segmented
            value={signupAllowed ? 'open' : 'closed'}
            onChange={(v) => saveSignup(v === 'open')}
            options={[
              { value: 'closed', label: 'Closed' },
              { value: 'open',   label: 'Open' },
            ]}
            ariaLabel="Sign-up policy"
          />
          {signupSaving ? <p className="sb-adminset__hint-text">{t?.('saving') || 'Saving…'}</p> : null}
        </Card>

        <Card className="sb-adminset__card">
          <Card.Head
            title={t?.('admin_settings_links') || 'System controls'}
            subtitle={t?.('admin_settings_links_sub') || 'Dedicated screens for the complex settings.'}
          />
          <nav className="sb-adminset__links">
            {SYSTEM_LINKS.map((l) => (
              <Link key={l.to} to={l.to} className="sb-adminset__link">
                <span className="sb-adminset__link-title">{l.title}</span>
                <span className="sb-adminset__link-sub">{l.sub}</span>
              </Link>
            ))}
          </nav>
        </Card>

        <Card className="sb-adminset__card">
          <Card.Head
            title={t?.('admin_settings_unmanaged') || 'Other settings'}
            subtitle={t?.('admin_settings_unmanaged_sub') || 'Raw key / value pairs.'}
          />
          {loading ? (
            <p className="sb-adminset__hint-text">{t?.('admin_settings_loading') || 'Loading…'}</p>
          ) : unmanaged.length === 0 ? (
            <p className="sb-adminset__hint-text">{t?.('admin_settings_no_unmanaged') || 'No unmanaged entries.'}</p>
          ) : (
            <Table>
              <thead>
                <tr>
                  <th>{t?.('admin_settings_key') || 'Key'}</th>
                  <th>{t?.('admin_settings_value') || 'Value'}</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {unmanaged.map((s) => {
                  const draft = edits[s.key];
                  const dirty = draft != null && draft !== s.value;
                  return (
                    <tr key={s.key}>
                      <td><code className="sb-adminset__key">{s.key}</code></td>
                      <td>
                        <input
                          className="sb-adminset__input"
                          value={draft ?? s.value ?? ''}
                          onChange={(e) =>
                            setEdits((cur) => ({ ...cur, [s.key]: e.target.value }))
                          }
                          disabled={savingKey === s.key}
                        />
                      </td>
                      <td>
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={!dirty || savingKey === s.key}
                          onClick={() => void saveOne(s.key)}
                        >
                          {savingKey === s.key ? (t?.('saving') || 'Saving…') : (t?.('save') || 'Save')}
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </Table>
          )}
        </Card>
      </motion.div>
    </AppShell>
  );
}
