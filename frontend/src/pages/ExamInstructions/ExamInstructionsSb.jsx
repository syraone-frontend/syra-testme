// SyraOne ExamInstructions (DESIGN.md Stage 5b). The /tests/:testId
// gateway screen — summarises the test, lists the readiness steps, and
// kicks off the proctoring journey. Reuses the existing getTest +
// normalizeTest + getJourneyRequirements utilities so the pre-flight
// logic is identical to legacy ExamInstructions.
import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { motion } from 'framer-motion';
import { getTest } from '../../services/test.service';
import { normalizeTest } from '../../utils/assessmentAdapters';
import { getJourneyRequirements } from '../../utils/proctoringRequirements';
import { readTestAccessError } from '../../utils/testAccessError';
import useLanguage from '../../hooks/useLanguage';
import useAuth from '../../hooks/useAuth';
import AppShell from '../../design/shell/AppShell';
import Dock from '../../design/shell/Dock';
import TopBar from '../../design/shell/TopBar';
import PageHead from '../../design/shell/PageHead';
import Card from '../../design/components/Card';
import Button from '../../design/components/Button';
import IconButton from '../../design/components/IconButton';
import {
  LEARNER_DOCK_ITEMS,
  LEARNER_TOPBAR_TABS,
} from '../../design/shell/learnerNav';
import { landCards, fileIn } from '../../design/motion';
import './ExamInstructionsSb.css';

export default function ExamInstructionsSb() {
  const { testId } = useParams();
  const navigate = useNavigate();
  const { t } = useLanguage();
  const { logout } = useAuth();
  const [test, setTest] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = () => {
    setLoading(true);
    setError('');
    if (!testId) {
      setError(t?.('instructions_invalid_link') || 'Invalid link.');
      setLoading(false);
      return;
    }
    getTest(testId)
      .then(({ data }) => {
        try {
          setTest(normalizeTest(data));
        } catch {
          setError(t?.('instructions_parse_error') || 'Could not read this test.');
        }
      })
      .catch((err) =>
        setError(readTestAccessError(err, t?.('instructions_load_error') || 'Could not load this test.')),
      )
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, [testId]);

  if (loading) {
    return (
      <AppShell>
        <Dock items={LEARNER_DOCK_ITEMS} />
        <TopBar tabs={LEARNER_TOPBAR_TABS} />
        <p className="sb-prep__hint">{t?.('loading_instructions') || 'Loading…'}</p>
      </AppShell>
    );
  }

  if (error) {
    return (
      <AppShell>
        <Dock items={LEARNER_DOCK_ITEMS} />
        <TopBar tabs={LEARNER_TOPBAR_TABS} />
        <PageHead
          back
          backTo="/tests"
          eyebrow={t?.('instructions_could_not_prepare') || 'Could not prepare this test'}
          title="Something blocked you"
        />
        <Card className="sb-prep__error">
          <p>{error}</p>
          <div className="sb-prep__error-actions">
            <Button variant="ghost" onClick={load}>
              {t?.('retry') || 'Retry'}
            </Button>
            <Button onClick={() => navigate('/tests')}>
              {t?.('instructions_back_to_tests') || 'Back to tests'}
            </Button>
          </div>
        </Card>
      </AppShell>
    );
  }

  if (!test) return null;

  const requirements = getJourneyRequirements(test.proctoring_config || {});
  const settings = test.settings || {};
  const heading = settings.instructions_heading || t?.('instructions_before_begin') || 'Before you begin';
  const body =
    settings.instructions_body ||
    settings.instructions ||
    t?.('instructions_review_guidance') ||
    'Review these steps so your attempt isn\u2019t interrupted.';
  const items = Array.isArray(settings.instructions_list) && settings.instructions_list.length
    ? settings.instructions_list
    : [
        t?.('instructions_stable_connection') || 'Stable internet connection.',
        t?.('instructions_close_tabs') || 'Close unrelated tabs.',
        t?.('instructions_id_ready') || 'Have your ID ready.',
        ...((requirements.systemCheckRequired || requirements.identityRequired)
          ? [
              requirements.screenRequired
                ? t?.('instructions_allow_cam_mic_screen') || 'Allow camera, microphone, and screen sharing.'
                : t?.('instructions_allow_cam_mic') || 'Allow camera and microphone.',
            ]
          : []),
        t?.('instructions_no_navigate_away') || 'Do not navigate away during the test.',
      ];

  const hasProctoring = requirements.systemCheckRequired || requirements.identityRequired;
  const startRoute = requirements.systemCheckRequired
    ? `/tests/${testId}/system-check`
    : requirements.identityRequired
      ? `/tests/${testId}/verify-identity`
      : `/tests/${testId}/rules`;

  const nextStepLabel = requirements.systemCheckRequired
    ? t?.('instructions_system_check') || 'System check'
    : requirements.identityRequired
      ? t?.('instructions_identity_check') || 'Identity check'
      : t?.('instructions_rules') || 'Rules';

  const summaryCards = [
    {
      label: t?.('instructions_next_step') || 'Next step',
      value: nextStepLabel,
      helper: requirements.systemCheckRequired
        ? t?.('instructions_system_check_helper') || 'Mic, camera, and screen check.'
        : requirements.identityRequired
          ? t?.('instructions_identity_check_helper') || 'Verify your identity.'
          : t?.('instructions_rules_helper') || 'Review the exam rules.',
    },
    {
      label: t?.('instructions_monitoring') || 'Monitoring',
      value: hasProctoring
        ? t?.('instructions_proctored') || 'Proctored'
        : t?.('instructions_standard') || 'Standard',
      helper: hasProctoring
        ? requirements.screenRequired
          ? t?.('instructions_cam_mic_screen_requested') || 'Camera + mic + screen'
          : t?.('instructions_cam_mic_requested') || 'Camera + microphone'
        : t?.('instructions_no_proctoring') || 'No proctoring required',
    },
    {
      label: t?.('instructions_attempt_policy') || 'Attempts',
      value: `${test.max_attempts} ${t?.('instructions_allowed') || 'allowed'}`,
      helper:
        test.passing_score != null
          ? `${t?.('instructions_passing_score') || 'Passing score'}: ${test.passing_score}%`
          : t?.('instructions_no_passing_threshold') || 'No passing threshold',
    },
  ];

  const details = [
    { label: t?.('type') || 'Type', value: test.exam_type || '—' },
    {
      label: t?.('instructions_time_limit') || 'Time limit',
      value: test.time_limit_minutes
        ? `${test.time_limit_minutes} ${t?.('time_min') || 'min'}`
        : t?.('instructions_unlimited') || 'Unlimited',
    },
    { label: t?.('instructions_max_attempts') || 'Max attempts', value: test.max_attempts ?? 1 },
    ...(test.passing_score != null
      ? [{ label: t?.('instructions_passing_score_label') || 'Passing', value: `${test.passing_score}%` }]
      : []),
  ];

  const checklist = [
    requirements.systemCheckRequired ? t?.('instructions_req_system_check') || 'System check' : null,
    requirements.identityRequired ? t?.('instructions_req_identity') || 'Identity check' : null,
    t?.('instructions_req_rules') || 'Rules review',
    test.time_limit_minutes
      ? `${t?.('instructions_countdown_timer') || 'Countdown timer'} ${test.time_limit_minutes} ${t?.('instructions_minutes') || 'min'}`
      : t?.('instructions_untimed') || 'Untimed',
  ].filter(Boolean);

  const primaryLabel = requirements.systemCheckRequired
    ? t?.('instructions_continue_system_check') || 'Continue to system check'
    : requirements.identityRequired
      ? t?.('instructions_continue_identity') || 'Continue to identity check'
      : t?.('instructions_continue_rules') || 'Continue to rules';

  return (
    <AppShell>
      <Dock items={LEARNER_DOCK_ITEMS} />
      <TopBar
        tabs={LEARNER_TOPBAR_TABS}
        tools={
          <IconButton aria-label="Sign out" onClick={logout}>
            <span aria-hidden="true">⇥</span>
          </IconButton>
        }
      />

      <PageHead
        back
        backTo="/tests"
        eyebrow={test.course_title || t?.('instructions_before_begin') || 'Before you begin'}
        title={test.title}
        actions={
          <>
            <Button variant="ghost" onClick={() => navigate('/tests')}>
              {t?.('instructions_back_to_tests') || 'Back'}
            </Button>
            <Button onClick={() => navigate(startRoute)}>{primaryLabel}</Button>
          </>
        }
      />

      <motion.section
        className="sb-prep__summary"
        initial="hidden"
        animate="visible"
        variants={landCards}
      >
        {summaryCards.map((card, i) => (
          <motion.div key={card.label} custom={i} variants={fileIn}>
            <Card className="sb-prep__summary-card">
              <span className="sb-prep__summary-label">{card.label}</span>
              <span className="sb-prep__summary-value">{card.value}</span>
              <span className="sb-prep__summary-helper">{card.helper}</span>
            </Card>
          </motion.div>
        ))}
      </motion.section>

      <section className="sb-prep__details">
        {details.map((d) => (
          <div key={d.label} className="sb-prep__detail">
            <span className="sb-prep__detail-label">{d.label}</span>
            <span className="sb-prep__detail-value">{d.value}</span>
          </div>
        ))}
      </section>

      {hasProctoring ? (
        <Card className="sb-prep__notice">
          <span className="sb-prep__notice-badge" aria-hidden="true">!</span>
          <div>
            <strong>{t?.('instructions_proctored_notice') || 'This test is proctored.'}</strong>
            <span>
              {' '}
              {t?.('instructions_cam_mic_monitored') || 'Camera and microphone are monitored.'}
              {requirements.screenRequired
                ? ` ${t?.('instructions_screen_required') || 'Screen sharing is required.'}`
                : ''}
              {' '}
              {t?.('instructions_quiet_environment') || 'Please be in a quiet environment.'}
            </span>
          </div>
        </Card>
      ) : null}

      <section className="sb-prep__columns">
        <Card className="sb-prep__guidance">
          <h3>{heading}</h3>
          <p>{body}</p>
          <ul>
            {items.map((item, i) => (
              <li key={i}>{item}</li>
            ))}
          </ul>
        </Card>

        <Card className="sb-prep__checklist">
          <h3>{t?.('instructions_journey_checklist') || 'Journey checklist'}</h3>
          <ul>
            {checklist.map((c) => (
              <li key={c}>
                <span className="sb-prep__check" aria-hidden="true">✓</span>
                <span>{c}</span>
              </li>
            ))}
          </ul>
        </Card>
      </section>

      <div className="sb-prep__footer-actions">
        <Button variant="ghost" onClick={() => navigate('/tests')}>
          {t?.('instructions_back_to_tests') || 'Back to tests'}
        </Button>
        <Button onClick={() => navigate(startRoute)}>{primaryLabel}</Button>
      </div>
    </AppShell>
  );
}
