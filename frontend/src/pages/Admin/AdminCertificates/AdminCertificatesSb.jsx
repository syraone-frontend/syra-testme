// SyraOne Admin Certificates (DESIGN.md Stage 4b cont). Per-test
// certificate editor: pick issue rule + customise text fields. Draft
// tests are editable; locked tests show the saved settings read-only.
// Reuses adminApi.allTests + adminApi.updateCertificate (the legacy
// save-certificate helper, called via updateTestCertificate below).
import { useEffect, useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import { adminApi } from '../../../services/admin.service';
import { normalizeAdminTest } from '../../../utils/assessmentAdapters';
import {
  CERTIFICATE_ISSUE_RULE_OPTIONS,
  DEFAULT_CERTIFICATE_ISSUE_RULE,
  normalizeCertificateIssueRule,
} from '../../../utils/certificates';
import useAuth from '../../../hooks/useAuth';
import useLanguage from '../../../hooks/useLanguage';
import AppShell from '../../../design/shell/AppShell';
import Dock from '../../../design/shell/Dock';
import TopBar from '../../../design/shell/TopBar';
import PageHead from '../../../design/shell/PageHead';
import Card from '../../../design/components/Card';
import Button from '../../../design/components/Button';
import PillInput from '../../../design/components/PillInput';
import Segmented from '../../../design/components/Segmented';
import IconButton from '../../../design/components/IconButton';
import {
  ADMIN_DOCK_ITEMS,
  ADMIN_TOPBAR_TABS,
} from '../../../design/shell/adminNav';
import { landCards, fileIn } from '../../../design/motion';
import './AdminCertificatesSb.css';

const EMPTY_CERT = {
  issue_rule: DEFAULT_CERTIFICATE_ISSUE_RULE,
  title: '',
  subtitle: '',
  issuer: '',
  signer: '',
};

function resolveError(err, fallback) {
  if (err?.userMessage) return err.userMessage;
  const detail = err?.response?.data?.detail;
  return typeof detail === 'string' ? detail : fallback;
}

function normalize(value) {
  const cert = {
    issue_rule: normalizeCertificateIssueRule(value?.issue_rule),
    title: value?.title?.trim?.() || '',
    subtitle: value?.subtitle?.trim?.() || '',
    issuer: value?.issuer?.trim?.() || '',
    signer: value?.signer?.trim?.() || '',
  };
  const hasContent = Object.entries(cert).some(([k, v]) => k !== 'issue_rule' && Boolean(v));
  return hasContent ? cert : null;
}

export default function AdminCertificatesSb() {
  const { logout } = useAuth();
  const { t } = useLanguage();
  const [exams, setExams] = useState([]);
  const [drafts, setDrafts] = useState({});
  const [loading, setLoading] = useState(true);
  const [savingId, setSavingId] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      const { data } = await adminApi.allTests();
      setExams((data?.items || []).map(normalizeAdminTest));
    } catch (err) {
      setError(resolveError(err, t?.('admin_certs_load_error') || 'Could not load tests.'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void load(); }, []);

  const getDraft = (exam) => ({ ...EMPTY_CERT, ...(exam.certificate ?? {}), ...(drafts[exam.id] ?? {}) });
  const setDraft = (id, field, value) =>
    setDrafts((d) => ({ ...d, [id]: { ...(d[id] ?? {}), [field]: value } }));

  async function save(exam) {
    if (exam.status !== 'DRAFT') {
      setError(t?.('admin_certs_only_draft') || 'Only DRAFT tests can be edited. Unpublish first.');
      return;
    }
    const draft = getDraft(exam);
    const payload = normalize(draft);
    setSavingId(exam.id);
    setError('');
    setNotice('');
    try {
      await adminApi.updateTest(exam.id, { certificate: payload });
      setExams((xs) => xs.map((x) => (x.id === exam.id ? { ...x, certificate: payload } : x)));
      setDrafts((d) => { const next = { ...d }; delete next[exam.id]; return next; });
      setNotice(`Saved certificate for "${exam.name || exam.title}".`);
    } catch (err) {
      setError(resolveError(err, 'Could not save certificate.'));
    } finally {
      setSavingId('');
    }
  }

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return exams
      .filter((x) => !q || String(x.name || x.title || '').toLowerCase().includes(q))
      .sort((a, b) => String(a.name || a.title || '').localeCompare(String(b.name || b.title || '')));
  }, [exams, search]);

  const configured = exams.filter((x) => x.certificate && Object.values(x.certificate).some((v) => typeof v === 'string' && v.trim())).length;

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
        eyebrow={t?.('admin_certs_title') || 'Certificates'}
        title={`${configured} / ${exams.length} configured`}
      />

      <div className="sb-admincert__toolbar">
        <PillInput
          label={t?.('search') || 'Search'}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={t?.('admin_certs_search') || 'Test name…'}
          type="search"
        />
      </div>

      {error ? (
        <div className="sb-admincert__alert sb-admincert__alert--error" role="alert">
          <span>{error}</span>
          <Button variant="ghost" size="sm" onClick={() => void load()}>{t?.('retry') || 'Retry'}</Button>
        </div>
      ) : null}
      {notice ? <div className="sb-admincert__alert sb-admincert__alert--ok" role="status">{notice}</div> : null}

      {loading ? (
        <p className="sb-admincert__hint">{t?.('admin_certs_loading') || 'Loading…'}</p>
      ) : filtered.length === 0 ? (
        <section className="sb-admincert__empty">
          <h3>{t?.('admin_certs_none') || 'No tests to configure.'}</h3>
        </section>
      ) : (
        <motion.div className="sb-admincert__grid" initial="hidden" animate="visible" variants={landCards}>
          {filtered.map((exam, i) => {
            const draft = getDraft(exam);
            const locked = exam.status !== 'DRAFT';
            return (
              <motion.div key={exam.id} custom={i} variants={fileIn}>
                <Card className={`sb-admincert__card ${locked ? 'is-locked' : ''}`}>
                  <Card.Head
                    title={exam.name || exam.title}
                    subtitle={locked
                      ? (t?.('admin_certs_locked') || 'Read-only — unpublish to edit.')
                      : (t?.('admin_certs_card_sub') || 'Certificate for test completion.')}
                  />
                  <div className="sb-admincert__field">
                    <span className="sb-admincert__field-label">{t?.('admin_certs_issue_rule') || 'Issue rule'}</span>
                    <Segmented
                      value={draft.issue_rule}
                      onChange={(v) => setDraft(exam.id, 'issue_rule', v)}
                      options={CERTIFICATE_ISSUE_RULE_OPTIONS.map((o) => ({
                        value: o.value,
                        label: t?.(o.labelKey) || o.label || o.value,
                      }))}
                    />
                  </div>
                  <PillInput
                    label={t?.('admin_certs_cert_title') || 'Certificate title'}
                    value={draft.title}
                    onChange={(e) => setDraft(exam.id, 'title', e.target.value)}
                    disabled={locked || savingId === exam.id}
                  />
                  <PillInput
                    label={t?.('admin_certs_subtitle') || 'Subtitle'}
                    value={draft.subtitle}
                    onChange={(e) => setDraft(exam.id, 'subtitle', e.target.value)}
                    disabled={locked || savingId === exam.id}
                  />
                  <PillInput
                    label={t?.('admin_certs_issuer') || 'Issuer'}
                    value={draft.issuer}
                    onChange={(e) => setDraft(exam.id, 'issuer', e.target.value)}
                    disabled={locked || savingId === exam.id}
                  />
                  <PillInput
                    label={t?.('admin_certs_signer') || 'Signer'}
                    value={draft.signer}
                    onChange={(e) => setDraft(exam.id, 'signer', e.target.value)}
                    disabled={locked || savingId === exam.id}
                  />
                  <div className="sb-admincert__actions">
                    <Button
                      onClick={() => void save(exam)}
                      disabled={locked || savingId === exam.id || !drafts[exam.id]}
                    >
                      {savingId === exam.id ? (t?.('saving') || 'Saving…') : (t?.('save') || 'Save')}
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
