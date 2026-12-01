// SyraOne Admin Dashboard (DESIGN.md Stage 4b). The first admin-side page
// on the new shell. Hero strip + attention chips + KPI grid are rewritten
// on the design system; the existing DashboardAnalytics +
// DashboardOperations sub-components are reused unchanged so chart /
// table surfaces keep working (they get their own pass in Stage 6).
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import { adminApi } from '../../../services/admin.service';
import { readPaginatedItems } from '../../../utils/pagination';
import DashboardAnalytics from './DashboardAnalytics';
import DashboardOperations from './DashboardOperations';
import { EMPTY_DASHBOARD, formatCompact, formatPercent, formatTime } from './dashboardConfig';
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
import './AdminDashboardSb.css';

export default function AdminDashboardSb() {
  const navigate = useNavigate();
  const { user, logout } = useAuth();
  const { t } = useLanguage();
  const [dashboard, setDashboard] = useState(EMPTY_DASHBOARD);
  const [auditLog, setAuditLog] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [warning, setWarning] = useState('');
  const mountedRef = useRef(false);
  const loadSequenceRef = useRef(0);

  const hasAnyData =
    auditLog.length > 0 ||
    Object.values(dashboard).some((v) => {
      if (Array.isArray(v)) return v.length > 0;
      if (v && typeof v === 'object') return Object.keys(v).length > 0;
      return Boolean(v);
    });

  const heroName = user?.name?.trim()?.split(/\s+/)[0] || user?.user_id || 'Admin';

  const load = async ({ preserveData = false } = {}) => {
    const seq = loadSequenceRef.current + 1;
    loadSequenceRef.current = seq;
    if (preserveData) setRefreshing(true);
    else setLoading(true);
    setError('');
    setWarning('');
    try {
      const results = await Promise.allSettled([
        adminApi.dashboard(),
        adminApi.auditLog({ skip: 0, limit: 8 }),
      ]);
      if (!mountedRef.current || seq !== loadSequenceRef.current) return;
      const [dashRes, auditRes] = results;
      const failed = results.filter((r) => r.status === 'rejected').length;
      setDashboard(
        dashRes.status === 'fulfilled'
          ? { ...EMPTY_DASHBOARD, ...(dashRes.value.data || {}) }
          : EMPTY_DASHBOARD,
      );
      setAuditLog(auditRes.status === 'fulfilled' ? readPaginatedItems(auditRes.value.data) : []);
      if (failed === results.length) {
        setError(t?.('admin_dash_failed_load') || 'Dashboard failed to load.');
      } else if (failed > 0) {
        setWarning(t?.('admin_dash_partial_load') || 'Some panels could not be loaded.');
      }
    } catch {
      if (!mountedRef.current || seq !== loadSequenceRef.current) return;
      setError(t?.('admin_dash_failed_load') || 'Dashboard failed to load.');
    } finally {
      if (!mountedRef.current || seq !== loadSequenceRef.current) return;
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    mountedRef.current = true;
    void load();
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const attention = [
    {
      label: t?.('admin_dash_needs_review') || 'Needs review',
      value: dashboard.awaiting_review_attempts,
      to: '/admin/attempt-analysis',
      tone: 'butter',
    },
    {
      label: t?.('admin_dash_high_risk') || 'High risk',
      value: dashboard.high_risk_attempts,
      to: '/admin/candidates',
      tone: 'tomato',
    },
    {
      label: t?.('admin_dash_open_tests') || 'Open tests',
      value: dashboard.open_tests || dashboard.published_tests,
      to: '/admin/tests',
      tone: 'pine',
    },
    {
      label: t?.('admin_dash_upcoming') || 'Upcoming',
      value: dashboard.upcoming_count,
      to: '/admin/sessions',
      tone: 'ink',
    },
  ];

  const kpis = [
    {
      label: t?.('admin_dash_platform_accounts') || 'Accounts',
      value: formatCompact(dashboard.total_users),
      helper: `${dashboard.active_users} ${t?.('admin_dash_active_right_now') || 'active now'}`,
      to: '/admin/users',
    },
    {
      label: t?.('admin_dash_learners') || 'Learners',
      value: formatCompact(dashboard.total_learners),
      helper: `${dashboard.total_instructors} ${t?.('admin_dash_instructors_supporting') || 'instructors'}`,
      to: '/admin/candidates',
    },
    {
      label: t?.('admin_dash_open_tests') || 'Open tests',
      value: formatCompact(dashboard.open_tests || dashboard.published_tests),
      helper: `${dashboard.closed_tests} ${t?.('admin_dash_closed_unpublished') || 'closed'}`,
      to: '/admin/tests',
    },
    {
      label: t?.('admin_dash_total_attempts') || 'Attempts',
      value: formatCompact(dashboard.total_attempts),
      helper: `${dashboard.in_progress_attempts} ${t?.('admin_dash_currently_in_progress') || 'in progress'}`,
      to: '/admin/attempt-analysis',
    },
    {
      label: t?.('admin_dash_average_score') || 'Avg score',
      value: formatPercent(dashboard.average_score, 1),
      helper: `${t?.('admin_dash_best_score') || 'Best'}: ${formatPercent(dashboard.best_score, 1)}`,
      to: '/admin/attempt-analysis',
    },
    {
      label: t?.('admin_dash_pass_rate') || 'Pass rate',
      value: formatPercent(dashboard.pass_rate, 1),
      helper: `${dashboard.completed_attempts} ${t?.('admin_dash_completed_attempts') || 'completed'}`,
      to: '/admin/reports',
    },
    {
      label: t?.('admin_dash_submitted_backlog') || 'Backlog',
      value: formatCompact(dashboard.awaiting_review_attempts),
      helper: t?.('admin_dash_awaiting_review') || 'awaiting review',
      to: '/admin/attempt-analysis',
    },
    {
      label: t?.('admin_dash_admin_team') || 'Admins',
      value: formatCompact(dashboard.total_admins),
      helper: t?.('admin_dash_admin_operators') || 'operators',
      to: '/admin/users',
    },
  ];

  const heroStats = [
    {
      label: t?.('admin_dash_pass_rate') || 'Pass rate',
      value: formatPercent(dashboard.pass_rate, 1),
      sub: `${dashboard.completed_attempts} ${t?.('admin_dash_completed_attempts') || 'completed'}`,
      tone: 'pine',
    },
    {
      label: t?.('admin_dash_needs_review') || 'Needs review',
      value: dashboard.awaiting_review_attempts,
      sub: t?.('admin_dash_submitted_needing_followup') || 'needs follow-up',
      tone: 'butter',
    },
    {
      label: t?.('admin_dash_high_risk') || 'High risk',
      value: dashboard.high_risk_attempts,
      sub: `${dashboard.medium_risk_attempts} ${t?.('admin_dash_medium_risk_attempts') || 'medium risk'}`,
      tone: 'tomato',
    },
    {
      label: t?.('admin_dash_upcoming_sessions') || 'Upcoming',
      value: dashboard.upcoming_count,
      sub: t?.('admin_dash_scheduled_pipeline') || 'scheduled pipeline',
      tone: 'ink',
    },
  ];

  return (
    <AppShell>
      <Dock items={ADMIN_DOCK_ITEMS} />
      <TopBar
        tabs={ADMIN_TOPBAR_TABS}
        tools={
          <>
            <IconButton
              aria-label="Refresh"
              onClick={() => void load({ preserveData: hasAnyData })}
              disabled={loading || refreshing}
            >
              <span aria-hidden="true">↻</span>
            </IconButton>
            <IconButton aria-label="Sign out" onClick={logout}>
              <span aria-hidden="true">⇥</span>
            </IconButton>
          </>
        }
      />

      <PageHead
        eyebrow={t?.('admin_dash_operations_cockpit') || 'Operations cockpit'}
        title={`${heroName}'s desk`}
        stats={[{ label: 'Attempts', value: formatCompact(dashboard.total_attempts) }, { label: 'Tests', value: formatCompact(dashboard.total_tests) }]}
        actions={
          <Button
            variant="ghost"
            onClick={() => void load({ preserveData: hasAnyData })}
            disabled={loading || refreshing}
          >
            {refreshing ? t?.('refreshing') || 'Refreshing…' : t?.('refresh') || 'Refresh'}
          </Button>
        }
      />

      {error ? (
        <div className="sb-admin-dash__alert sb-admin-dash__alert--error" role="alert">
          <span>{error}</span>
          <Button variant="ghost" size="sm" onClick={() => void load({ preserveData: hasAnyData })}>
            {t?.('retry') || 'Retry'}
          </Button>
        </div>
      ) : null}
      {warning ? (
        <div className="sb-admin-dash__alert sb-admin-dash__alert--warn" role="status">
          <span>{warning}</span>
          <Button variant="ghost" size="sm" onClick={() => void load({ preserveData: hasAnyData })}>
            {t?.('refresh') || 'Refresh'}
          </Button>
        </div>
      ) : null}

      <motion.section
        className="sb-admin-dash__hero-wrap"
        initial="hidden"
        animate="visible"
        variants={landCards}
      >
        <Card className="sb-admin-dash__hero">
          <div className="sb-admin-dash__hero-main">
            <p className="sb-admin-dash__hero-eyebrow">
              {t?.('admin_dash_operations_cockpit') || 'Operations cockpit'}
            </p>
            <h2 className="sb-admin-dash__hero-title">
              {t?.('admin_dash_hero_welcome') || 'Welcome back'}, {heroName}
            </h2>
            <p className="sb-admin-dash__hero-sub">
              {t?.('admin_dash_hero_subtitle') ||
                'Everything you need to run exams today, in one place.'}
            </p>
            <div className="sb-admin-dash__hero-meta">
              <span>
                {t?.('admin_dash_last_refreshed') || 'Last refreshed'}{' '}
                {dashboard.generated_at
                  ? formatTime(dashboard.generated_at)
                  : t?.('admin_dash_just_now') || 'just now'}
              </span>
            </div>
            <div className="sb-admin-dash__hero-actions">
              {[
                ['/admin/candidates', t?.('admin_dash_candidates') || 'Candidates'],
                ['/admin/tests', t?.('admin_dash_tests') || 'Tests'],
                ['/admin/sessions', t?.('admin_dash_sessions') || 'Sessions'],
                ['/admin/audit-log', t?.('admin_dash_audit_log') || 'Audit log'],
              ].map(([to, label]) => (
                <Button key={to} variant="ghost" size="sm" onClick={() => navigate(to)}>
                  {label}
                </Button>
              ))}
            </div>
          </div>

          <div className="sb-admin-dash__hero-stats">
            {heroStats.map((stat) => (
              <div
                key={stat.label}
                className={`sb-admin-dash__hero-stat sb-admin-dash__hero-stat--${stat.tone}`}
              >
                <span className="sb-admin-dash__hero-stat-value">{stat.value}</span>
                <span className="sb-admin-dash__hero-stat-label">{stat.label}</span>
                <span className="sb-admin-dash__hero-stat-sub">{stat.sub}</span>
              </div>
            ))}
          </div>
        </Card>
      </motion.section>

      <section className="sb-admin-dash__attention">
        {attention.map((item, i) => (
          <motion.button
            key={item.label}
            type="button"
            className={`sb-admin-dash__chip sb-admin-dash__chip--${item.tone}`}
            onClick={() => navigate(item.to)}
            custom={i}
            variants={fileIn}
            initial="hidden"
            animate="visible"
          >
            <span className="sb-admin-dash__chip-label">{item.label}</span>
            <strong className="sb-admin-dash__chip-value">{item.value ?? 0}</strong>
          </motion.button>
        ))}
      </section>

      <motion.section
        className="sb-admin-dash__kpis"
        initial="hidden"
        animate="visible"
        variants={landCards}
      >
        {kpis.map((card, i) => (
          <motion.button
            key={card.label}
            type="button"
            className="sb-admin-dash__kpi"
            onClick={() => navigate(card.to)}
            custom={i}
            variants={fileIn}
          >
            <span className="sb-admin-dash__kpi-value">{card.value}</span>
            <span className="sb-admin-dash__kpi-label">{card.label}</span>
            <span className="sb-admin-dash__kpi-helper">{card.helper}</span>
          </motion.button>
        ))}
      </motion.section>

      {!loading || hasAnyData ? (
        <section className="sb-admin-dash__legacy-wrap">
          {/* Reused legacy sub-components — chart + table surfaces keep
              working on their current styling until Stage 6 rewrites them. */}
          <DashboardAnalytics
            dashboard={dashboard}
            attemptStatusBreakdown={dashboard.attempt_status_breakdown || []}
            scoreDistribution={dashboard.score_distribution || []}
            roleDistribution={(dashboard.role_distribution || []).filter((i) => i.value > 0)}
            testStatusBreakdown={(dashboard.test_status_breakdown || []).filter((i) => i.value > 0)}
            trendData={dashboard.recent_attempt_trend || []}
          />
          <DashboardOperations
            auditLog={auditLog}
            flaggedAttempts={dashboard.recent_flagged_attempts || []}
            navigate={navigate}
            funnelStats={{
              totalLearners: dashboard.total_learners || 0,
              totalAttempts: dashboard.total_attempts || 0,
              completedAttempts: dashboard.completed_attempts || 0,
              passRate: dashboard.pass_rate || 0,
              awaitingReview: dashboard.awaiting_review_attempts || 0,
            }}
          />
        </section>
      ) : (
        <p className="sb-admin-dash__hint">{t?.('loading_admin_dashboard') || 'Loading dashboard…'}</p>
      )}
    </AppShell>
  );
}
