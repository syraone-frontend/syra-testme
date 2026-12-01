// SyraOne Admin Subscribers (DESIGN.md Stage 4b cont). Email list stored
// as a settings entry. PillInput for add + search, Table of subscribers
// with two-click delete (confirm pattern). Reuses adminApi.settings +
// updateSetting unchanged.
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
import {
  ADMIN_DOCK_ITEMS,
  ADMIN_TOPBAR_TABS,
} from '../../../design/shell/adminNav';
import { landCards } from '../../../design/motion';
import './AdminSubscribersSb.css';

const KEY = 'subscribers';
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

function parseJsonArray(raw) {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set();
    return parsed
      .map((e) => String(e || '').trim().toLowerCase())
      .filter((e) => {
        if (!e || seen.has(e)) return false;
        seen.add(e);
        return true;
      });
  } catch { return []; }
}

function parseEmailInput(raw) {
  const seen = new Set();
  return String(raw || '')
    .split(/[\s,;]+/)
    .map((e) => e.trim().toLowerCase())
    .filter((e) => {
      if (!e || seen.has(e)) return false;
      seen.add(e);
      return true;
    });
}

export default function AdminSubscribersSb() {
  const { logout } = useAuth();
  const { t } = useLanguage();
  const [subs, setSubs] = useState([]);
  const [email, setEmail] = useState('');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [pendingRemove, setPendingRemove] = useState('');

  const load = async () => {
    setLoading(true);
    try {
      const { data } = await adminApi.settings();
      const existing = (data || []).find((s) => s.key === KEY);
      setSubs(parseJsonArray(existing?.value));
      setError('');
    } catch {
      setSubs([]);
      setError(t?.('admin_subscribers_load_failed') || 'Could not load subscribers.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void load(); }, []);

  async function persist(next) {
    setSaving(true);
    setError('');
    try {
      await adminApi.updateSetting(KEY, JSON.stringify(next));
      return true;
    } catch (err) {
      setError(err?.response?.data?.detail || t?.('admin_subscribers_save_failed') || 'Save failed.');
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function add(e) {
    e?.preventDefault?.();
    setNotice('');
    const entries = parseEmailInput(email);
    if (!entries.length) return;
    const invalid = entries.find((v) => !EMAIL_RE.test(v));
    if (invalid) {
      setError(`Invalid email: ${invalid}`);
      return;
    }
    const newOnes = entries.filter((v) => !subs.includes(v));
    if (!newOnes.length) {
      setError(t?.('admin_subscribers_already_in_list') || 'Already in the list.');
      return;
    }
    const next = [...subs, ...newOnes];
    if (await persist(next)) {
      setSubs(next);
      setEmail('');
      setNotice(newOnes.length === 1 ? 'Added 1 subscriber.' : `Added ${newOnes.length} subscribers.`);
    }
  }

  async function remove(entry) {
    if (pendingRemove !== entry) {
      setPendingRemove(entry);
      return;
    }
    const next = subs.filter((s) => s !== entry);
    if (await persist(next)) {
      setSubs(next);
      setPendingRemove('');
      setNotice('Removed.');
    }
  }

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return subs;
    return subs.filter((e) => e.includes(q));
  }, [subs, search]);

  const domains = new Set(subs.map((e) => e.split('@')[1]).filter(Boolean));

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
        eyebrow={t?.('admin_subscribers_title') || 'Subscribers'}
        title={`${subs.length} ${subs.length === 1 ? 'subscriber' : 'subscribers'}`}
        stats={[
          { label: 'Visible', value: filtered.length },
          { label: 'Domains', value: domains.size },
        ]}
      />

      <form onSubmit={add} className="sb-adminsubs__add">
        <PillInput
          label={t?.('admin_subscribers_add_label') || 'Add subscribers'}
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="a@example.com, b@example.com"
          disabled={saving}
        />
        <Button type="submit" disabled={saving || !email.trim()}>
          {saving ? (t?.('saving') || 'Saving…') : (t?.('admin_subscribers_add') || 'Add')}
        </Button>
      </form>

      <div className="sb-adminsubs__toolbar">
        <PillInput
          label={t?.('search') || 'Search'}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={t?.('admin_subscribers_search_placeholder') || 'Filter by email or domain…'}
          type="search"
        />
      </div>

      {error ? (
        <div className="sb-adminsubs__alert sb-adminsubs__alert--error" role="alert">
          <span>{error}</span>
          <Button variant="ghost" size="sm" onClick={() => { setError(''); void load(); }}>{t?.('retry') || 'Retry'}</Button>
        </div>
      ) : null}
      {notice ? <div className="sb-adminsubs__alert sb-adminsubs__alert--ok" role="status">{notice}</div> : null}

      {loading ? (
        <p className="sb-adminsubs__hint">{t?.('admin_subscribers_loading') || 'Loading…'}</p>
      ) : filtered.length === 0 ? (
        <section className="sb-adminsubs__empty">
          <h3>
            {subs.length === 0
              ? t?.('admin_subscribers_none') || 'No subscribers yet.'
              : t?.('admin_subscribers_no_match') || 'No matches.'}
          </h3>
        </section>
      ) : (
        <motion.div initial="hidden" animate="visible" variants={landCards}>
          <Table>
            <thead>
              <tr>
                <th>{t?.('email') || 'Email'}</th>
                <th>{t?.('admin_subscribers_domain') || 'Domain'}</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((entry) => (
                <tr key={entry}>
                  <td><span className="sb-adminsubs__email">{entry}</span></td>
                  <td className="sb-table__muted">{entry.split('@')[1] || '—'}</td>
                  <td>
                    <Button
                      variant={pendingRemove === entry ? 'danger' : 'ghost'}
                      size="sm"
                      disabled={saving}
                      onClick={() => void remove(entry)}
                    >
                      {pendingRemove === entry
                        ? (t?.('admin_subscribers_confirm_remove') || 'Confirm remove')
                        : (t?.('delete') || 'Remove')}
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        </motion.div>
      )}
    </AppShell>
  );
}
