// SyraOne Admin Integrations (DESIGN.md Stage 4b cont). Three fixed
// channels (slack / teams / webhook); each has enabled toggle + URL +
// secret fields, Save + Test buttons. Reuses adminApi.settings +
// updateSetting('integrations_config') + testIntegrations unchanged.
import { useEffect, useState } from 'react';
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
import { landCards, fileIn } from '../../../design/motion';
import './AdminIntegrationsSb.css';

const KEY = 'integrations_config';
const URL_RE = /^https?:\/\//i;

function parseJsonObject(raw) {
  if (!raw) return {};
  try {
    const p = JSON.parse(raw);
    return p && typeof p === 'object' && !Array.isArray(p) ? p : {};
  } catch { return {}; }
}

function normalizeConfig(cfg = {}) {
  return Object.fromEntries(
    Object.entries(cfg).map(([k, v]) => [
      k,
      {
        enabled: v?.enabled === true,
        url: String(v?.url || '').trim(),
        secret: String(v?.secret || '').trim(),
      },
    ]),
  );
}

export default function AdminIntegrationsSb() {
  const { t } = useLanguage();
  const { logout } = useAuth();

  const INTEGRATIONS = [
    { key: 'slack',   name: 'Slack',           desc: 'Post alerts to a Slack channel via webhook.',           urlLabel: 'Webhook URL' },
    { key: 'teams',   name: 'Microsoft Teams', desc: 'Post alerts to a Teams channel via connector webhook.', urlLabel: 'Webhook URL' },
    { key: 'webhook', name: 'Generic webhook', desc: 'POST events to an arbitrary endpoint.',                  urlLabel: 'Endpoint URL' },
  ];

  const [saved, setSaved] = useState({});
  const [drafts, setDrafts] = useState({});
  const [loading, setLoading] = useState(true);
  const [savingKey, setSavingKey] = useState('');
  const [testingKey, setTestingKey] = useState('');
  const [testResults, setTestResults] = useState({});
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  const load = async () => {
    setLoading(true);
    setDrafts({});
    setTestResults({});
    try {
      const { data } = await adminApi.settings();
      const existing = (data || []).find((s) => s.key === KEY);
      setSaved(normalizeConfig(parseJsonObject(existing?.value)));
      setError('');
    } catch {
      setSaved({});
      setError(t?.('admin_integrations_load_error') || 'Could not load integrations.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void load(); }, []);

  const getState = (key) => ({
    enabled: false, url: '', secret: '',
    ...(saved[key] || {}),
    ...(drafts[key] || {}),
  });

  const setDraft = (key, field, value) =>
    setDrafts((d) => ({ ...d, [key]: { ...(d[key] || {}), [field]: value } }));

  async function save(intKey) {
    setSavingKey(intKey);
    setError('');
    setNotice('');
    const state = getState(intKey);
    if (state.enabled && !URL_RE.test(state.url)) {
      setError(`${intKey}: URL must start with http(s)://.`);
      setSavingKey('');
      return;
    }
    const next = { ...saved, [intKey]: state };
    try {
      await adminApi.updateSetting(KEY, JSON.stringify(next));
      setSaved(normalizeConfig(next));
      setDrafts((d) => { const copy = { ...d }; delete copy[intKey]; return copy; });
      setNotice(`Saved ${intKey}.`);
    } catch (err) {
      setError(err?.response?.data?.detail || `Save failed for ${intKey}.`);
    } finally {
      setSavingKey('');
    }
  }

  async function test(intKey) {
    setTestingKey(intKey);
    setTestResults((r) => ({ ...r, [intKey]: null }));
    try {
      const state = getState(intKey);
      await adminApi.testIntegrations({ [intKey]: state });
      setTestResults((r) => ({ ...r, [intKey]: 'ok' }));
    } catch (err) {
      setTestResults((r) => ({ ...r, [intKey]: err?.response?.data?.detail || 'Test failed.' }));
    } finally {
      setTestingKey('');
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
        eyebrow={t?.('admin_integrations_title') || 'Integrations'}
        title={`${INTEGRATIONS.filter((i) => saved[i.key]?.enabled).length} / ${INTEGRATIONS.length} enabled`}
      />

      {error ? (
        <div className="sb-adminint__alert sb-adminint__alert--error" role="alert">
          <span>{error}</span>
          <Button variant="ghost" size="sm" onClick={() => void load()}>{t?.('retry') || 'Retry'}</Button>
        </div>
      ) : null}
      {notice ? <div className="sb-adminint__alert sb-adminint__alert--ok" role="status">{notice}</div> : null}

      {loading ? (
        <p className="sb-adminint__hint">{t?.('admin_integrations_loading') || 'Loading…'}</p>
      ) : (
        <motion.div className="sb-adminint__grid" initial="hidden" animate="visible" variants={landCards}>
          {INTEGRATIONS.map((integration, i) => {
            const state = getState(integration.key);
            const dirty = Boolean(drafts[integration.key]);
            const result = testResults[integration.key];
            return (
              <motion.div key={integration.key} custom={i} variants={fileIn}>
                <Card className="sb-adminint__card">
                  <Card.Head title={integration.name} subtitle={integration.desc} />
                  <div className="sb-adminint__field">
                    <span className="sb-adminint__field-label">Status</span>
                    <Segmented
                      value={state.enabled ? 'on' : 'off'}
                      onChange={(v) => setDraft(integration.key, 'enabled', v === 'on')}
                      options={[
                        { value: 'off', label: 'Off' },
                        { value: 'on',  label: 'On' },
                      ]}
                    />
                  </div>
                  <PillInput
                    label={integration.urlLabel}
                    value={state.url}
                    onChange={(e) => setDraft(integration.key, 'url', e.target.value)}
                    placeholder="https://…"
                    disabled={savingKey === integration.key}
                  />
                  <PillInput
                    label="Shared secret (optional)"
                    value={state.secret}
                    onChange={(e) => setDraft(integration.key, 'secret', e.target.value)}
                    type="password"
                    autoComplete="off"
                    disabled={savingKey === integration.key}
                  />
                  {result ? (
                    <div className={`sb-adminint__result sb-adminint__result--${result === 'ok' ? 'ok' : 'bad'}`}>
                      {result === 'ok' ? '✓ Test succeeded' : `✕ ${result}`}
                    </div>
                  ) : null}
                  <div className="sb-adminint__actions">
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => void test(integration.key)}
                      disabled={testingKey === integration.key || !state.url}
                    >
                      {testingKey === integration.key ? 'Testing…' : 'Test'}
                    </Button>
                    <Button
                      onClick={() => void save(integration.key)}
                      disabled={!dirty || savingKey === integration.key}
                    >
                      {savingKey === integration.key ? (t?.('saving') || 'Saving…') : (t?.('save') || 'Save')}
                    </Button>
                  </div>
                </Card>
              </motion.div>
            );
          })}
        </motion.div>
      )}
    </AppShell>
  );
}
