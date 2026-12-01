// SyraOne Admin Roles & Permissions (DESIGN.md Stage 4b cont). Matrix
// of features × roles with toggleable cells. Reuses adminApi.getSetting
// + updateSetting('permissions_config') + canonicalizePermissionRows
// unchanged.
import { useEffect, useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import { adminApi } from '../../../services/admin.service';
import { canonicalizePermissionRows, DEFAULT_PERMISSION_ROWS } from '../../../utils/permissions';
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
import {
  ADMIN_DOCK_ITEMS,
  ADMIN_TOPBAR_TABS,
} from '../../../design/shell/adminNav';
import { landCards } from '../../../design/motion';
import './AdminRolesPermissionsSb.css';

const DEFAULTS = DEFAULT_PERMISSION_ROWS;
const KEY = 'permissions_config';
const ADMIN_LOCKED = new Set(['Manage Roles', 'System Settings']);
const ROLES = ['ADMIN', 'INSTRUCTOR', 'LEARNER'];

function serialize(rows) {
  return JSON.stringify(canonicalizePermissionRows(rows));
}

export default function AdminRolesPermissionsSb() {
  const { logout } = useAuth();
  const { t } = useLanguage();
  const [perms, setPerms] = useState(DEFAULTS);
  const [saved, setSaved] = useState(DEFAULTS);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    adminApi.getSetting(KEY).then(({ data }) => {
      if (cancelled) return;
      const raw = data?.value;
      if (!raw) { setPerms(DEFAULTS); setSaved(DEFAULTS); return; }
      try {
        const parsed = canonicalizePermissionRows(JSON.parse(raw));
        setPerms(parsed);
        setSaved(parsed);
      } catch {
        setPerms(DEFAULTS);
        setSaved(DEFAULTS);
        setError(t?.('admin_roles_invalid_permissions') || 'Stored permissions config was invalid. Showing defaults.');
      }
    }).catch(() => {
      if (!cancelled) {
        setPerms(DEFAULTS);
        setSaved(DEFAULTS);
        setError(t?.('admin_roles_load_error') || 'Could not load permissions.');
      }
    }).finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [t]);

  const dirty = useMemo(() => serialize(perms) !== serialize(saved), [perms, saved]);

  const toggle = (idx, role) => {
    setPerms((cur) => cur.map((p, i) => (i === idx ? { ...p, [role]: !p[role] } : p)));
  };

  async function save() {
    const canonical = canonicalizePermissionRows(perms);
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const { data } = await adminApi.updateSetting(KEY, JSON.stringify(canonical));
      let stored = canonical;
      try {
        const parsed = canonicalizePermissionRows(JSON.parse(data?.value || '[]'));
        if (parsed.length > 0) stored = parsed;
      } catch { /* fall through */ }
      setPerms(stored);
      setSaved(stored);
      setNotice(t?.('admin_roles_saved') || 'Permissions saved.');
    } catch (err) {
      setError(err?.response?.data?.detail || 'Save failed.');
    } finally { setSaving(false); }
  }

  function revert() {
    setPerms(saved);
    setNotice('');
    setError('');
  }

  function reset() {
    if (!window.confirm('Reset all permissions to defaults?')) return;
    setPerms(DEFAULTS);
    setNotice(t?.('admin_roles_reset') || 'Reset to defaults — remember to save.');
  }

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return perms;
    return perms.filter((p) => String(p.feature || '').toLowerCase().includes(q));
  }, [perms, search]);

  return (
    <AppShell>
      <Dock items={ADMIN_DOCK_ITEMS} />
      <TopBar
        tabs={ADMIN_TOPBAR_TABS}
        tools={
          <IconButton aria-label="Sign out" onClick={logout}><span aria-hidden="true">⇥</span></IconButton>
        }
      />

      <PageHead
        eyebrow={t?.('admin_roles_title') || 'Roles & permissions'}
        title={`${perms.length} features`}
        stats={ROLES.map((role) => ({
          label: role,
          value: perms.filter((p) => p[role]).length,
        }))}
        actions={
          <>
            <Button variant="ghost" onClick={reset} disabled={saving}>Reset defaults</Button>
            <Button variant="ghost" onClick={revert} disabled={!dirty || saving}>Revert</Button>
            <Button onClick={save} disabled={!dirty || saving}>
              {saving ? 'Saving…' : 'Save'}
            </Button>
          </>
        }
      />

      <div className="sb-adminperms__toolbar">
        <PillInput
          label="Search feature"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Feature name…"
          type="search"
        />
      </div>

      {error ? <div className="sb-adminperms__alert sb-adminperms__alert--error" role="alert">{error}</div> : null}
      {notice ? <div className="sb-adminperms__alert sb-adminperms__alert--ok" role="status">{notice}</div> : null}

      {loading ? (
        <p className="sb-adminperms__hint">Loading…</p>
      ) : (
        <motion.div initial="hidden" animate="visible" variants={landCards}>
          <Table>
            <thead>
              <tr>
                <th>Feature</th>
                {ROLES.map((role) => <th key={role} className="sb-adminperms__role-col">{role}</th>)}
              </tr>
            </thead>
            <tbody>
              {filtered.map((row) => {
                const originalIdx = perms.indexOf(row);
                const adminLocked = ADMIN_LOCKED.has(row.feature);
                return (
                  <tr key={row.feature}>
                    <td><span className="sb-adminperms__feature">{row.feature}</span></td>
                    {ROLES.map((role) => {
                      const locked = adminLocked && role === 'ADMIN';
                      return (
                        <td key={role} className="sb-adminperms__cell">
                          <button
                            type="button"
                            className={`sb-adminperms__toggle ${row[role] ? 'is-on' : ''} ${locked ? 'is-locked' : ''}`}
                            onClick={() => !locked && toggle(originalIdx, role)}
                            aria-pressed={Boolean(row[role])}
                            aria-label={`${row.feature} — ${role}`}
                            disabled={locked}
                            title={locked ? 'Required for ADMIN role' : ''}
                          >
                            {row[role] ? '✓' : ''}
                          </button>
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </Table>
        </motion.div>
      )}
    </AppShell>
  );
}
