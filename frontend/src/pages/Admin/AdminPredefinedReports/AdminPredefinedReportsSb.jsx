// SyraOne Admin Predefined Reports (DESIGN.md Stage 4b cont). Three
// canned CSV reports (test performance / proctoring alerts / learner
// activity). Reuses adminApi.generatePredefinedReport + the blob
// download pattern from legacy.
import { useState } from 'react';
import { motion } from 'framer-motion';
import { adminApi } from '../../../services/admin.service';
import { readBlobErrorMessage } from '../../../utils/httpErrors';
import useAuth from '../../../hooks/useAuth';
import useLanguage from '../../../hooks/useLanguage';
import AppShell from '../../../design/shell/AppShell';
import Dock from '../../../design/shell/Dock';
import TopBar from '../../../design/shell/TopBar';
import PageHead from '../../../design/shell/PageHead';
import Card from '../../../design/components/Card';
import Button from '../../../design/components/Button';
import IconButton from '../../../design/components/IconButton';
import {
  ADMIN_DOCK_ITEMS,
  ADMIN_TOPBAR_TABS,
} from '../../../design/shell/adminNav';
import { landCards, fileIn } from '../../../design/motion';
import './AdminPredefinedReportsSb.css';

export default function AdminPredefinedReportsSb() {
  const { t } = useLanguage();
  const { logout } = useAuth();

  const PREDEFINED = [
    {
      key: 'test-performance',
      title: t?.('admin_predef_test_performance_title') || 'Test performance',
      desc: t?.('admin_predef_test_performance_desc') || 'Per-test attempts, average score, pass rate.',
      columns: ['Test', 'Attempts', 'Avg score', 'Pass rate'],
      audience: t?.('admin_predef_test_performance_audience') || 'Admins reviewing content quality',
      cadence: t?.('admin_predef_test_performance_cadence') || 'Weekly',
      tone: 'pine',
    },
    {
      key: 'proctoring-alerts',
      title: t?.('admin_predef_proctoring_title') || 'Proctoring alerts',
      desc: t?.('admin_predef_proctoring_desc') || 'Attempts with high/medium risk alerts.',
      columns: ['Attempt', 'User', 'High alerts', 'Medium alerts'],
      audience: t?.('admin_predef_proctoring_audience') || 'Integrity reviewers',
      cadence: t?.('admin_predef_proctoring_cadence') || 'Daily',
      tone: 'tomato',
    },
    {
      key: 'learner-activity',
      title: t?.('admin_predef_learner_title') || 'Learner activity',
      desc: t?.('admin_predef_learner_desc') || 'Attempts started + submitted per learner.',
      columns: ['User', 'Attempts', 'Submitted'],
      audience: t?.('admin_predef_learner_audience') || 'Instructors following cohorts',
      cadence: t?.('admin_predef_learner_cadence') || 'On demand',
      tone: 'butter',
    },
  ];

  const [loadingKey, setLoadingKey] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  async function generate(key) {
    const report = PREDEFINED.find((r) => r.key === key);
    setLoadingKey(key);
    setError('');
    setNotice('');
    try {
      const res = await adminApi.generatePredefinedReport(key);
      const blob = new Blob([res.data], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${key}.csv`;
      a.click();
      URL.revokeObjectURL(url);
      setNotice(`Downloaded "${report?.title || key}" as CSV.`);
    } catch (e) {
      setError(await readBlobErrorMessage(e, t?.('admin_predef_reports_failed_generate') || 'Report generation failed.'));
    } finally {
      setLoadingKey('');
    }
  }

  return (
    <AppShell>
      <Dock items={ADMIN_DOCK_ITEMS} />
      <TopBar
        tabs={ADMIN_TOPBAR_TABS}
        tools={
          <IconButton aria-label="Sign out" onClick={logout}>
            <span aria-hidden="true">⇥</span>
          </IconButton>
        }
      />

      <PageHead
        eyebrow={t?.('admin_predef_reports_title') || 'Predefined reports'}
        title={`${PREDEFINED.length} canned reports`}
      />

      {error ? <div className="sb-adminpredef__alert sb-adminpredef__alert--error" role="alert">{error}</div> : null}
      {notice ? <div className="sb-adminpredef__alert sb-adminpredef__alert--ok" role="status">{notice}</div> : null}

      <motion.div className="sb-adminpredef__grid" initial="hidden" animate="visible" variants={landCards}>
        {PREDEFINED.map((r, i) => (
          <motion.div key={r.key} custom={i} variants={fileIn}>
            <Card className={`sb-adminpredef__card sb-adminpredef__card--${r.tone}`}>
              <Card.Head title={r.title} subtitle={r.desc} />
              <div className="sb-adminpredef__chips">
                <span className="sb-adminpredef__chip">{r.columns.length} columns</span>
                <span className="sb-adminpredef__chip">CSV export</span>
              </div>
              <div className="sb-adminpredef__meta">
                <div>
                  <span className="sb-adminpredef__meta-label">Audience</span>
                  <span>{r.audience}</span>
                </div>
                <div>
                  <span className="sb-adminpredef__meta-label">Cadence</span>
                  <span>{r.cadence}</span>
                </div>
              </div>
              <div className="sb-adminpredef__cols-label">Columns</div>
              <div className="sb-adminpredef__cols">
                {r.columns.map((c) => <span key={c} className="sb-adminpredef__col">{c}</span>)}
              </div>
              <div className="sb-adminpredef__actions">
                <Button onClick={() => void generate(r.key)} disabled={loadingKey === r.key}>
                  {loadingKey === r.key ? (t?.('admin_predef_reports_working') || 'Generating…') : (t?.('admin_predef_reports_generate') || 'Generate CSV')}
                </Button>
              </div>
            </Card>
          </motion.div>
        ))}
      </motion.div>
    </AppShell>
  );
}
