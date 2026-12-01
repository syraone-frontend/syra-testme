// SyraOne RulesPage (DESIGN.md Stage 5c). Last stop before the proctored
// attempt starts — shows journey prerequisites, the rule list, the
// agreement checkbox, and kicks off (or redirects back to the system
// check / identity check). Reuses every utility from legacy RulesPage so
// the attempt-start logic is unchanged.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { motion } from 'framer-motion';
import { getAttempt } from '../../services/attempt.service';
import { getTest } from '../../services/test.service';
import { setAttemptId, setAttemptTestId } from '../../utils/attemptSession';
import { resolveAttempt } from '../../utils/journeyAttempt';
import { getJourneyRequirements } from '../../utils/proctoringRequirements';
import { readTestAccessError } from '../../utils/testAccessError';
import useLanguage from '../../hooks/useLanguage';
import AppShell from '../../design/shell/AppShell';
import PageHead from '../../design/shell/PageHead';
import Card from '../../design/components/Card';
import Button from '../../design/components/Button';
import { landCards, fileIn } from '../../design/motion';
import './RulesPageSb.css';

const START_ERROR_STORAGE_PREFIX = 'journey_start_error:';

function consumeJourneyStartError(testId) {
  try {
    const key = `${START_ERROR_STORAGE_PREFIX}${testId}`;
    const msg = sessionStorage.getItem(key) || '';
    if (msg) sessionStorage.removeItem(key);
    return msg;
  } catch {
    return '';
  }
}

export default function RulesPageSb() {
  const { testId } = useParams();
  const navigate = useNavigate();
  const { t } = useLanguage();

  const DEFAULT_RULES = useMemo(
    () => [
      t?.('rules_no_external_resources') || 'No external resources.',
      t?.('rules_no_communication') || 'No communication with others.',
      t?.('rules_face_visible') || 'Keep your face visible to the camera.',
      t?.('rules_no_mobile') || 'No mobile phones nearby.',
      t?.('rules_stay_fullscreen') || 'Stay in fullscreen mode.',
      t?.('rules_no_navigate_away') || 'Do not navigate away from the test.',
      t?.('rules_suspicious_flagged') || 'Suspicious behaviour will be flagged.',
      t?.('rules_violations_termination') || 'Violations may terminate your attempt.',
    ],
    [t],
  );

  const [agreed, setAgreed] = useState(false);
  const [starting, setStarting] = useState(false);
  const [configLoading, setConfigLoading] = useState(true);
  const [configError, setConfigError] = useState('');
  const [error, setError] = useState('');
  const [rules, setRules] = useState([]);
  const [requirements, setRequirements] = useState(getJourneyRequirements({}));

  const precheckFlags = useMemo(() => {
    try {
      return JSON.parse(sessionStorage.getItem('precheck_flags') || '{}') || {};
    } catch {
      return {};
    }
  }, []);
  const systemCheckRecorded = Boolean(Object.keys(precheckFlags).length);
  const systemCheckSatisfied = !requirements.systemCheckRequired || systemCheckRecorded;

  const prereqCards = useMemo(() => {
    const cards = [];
    if (requirements.systemCheckRequired) {
      cards.push({
        label: t?.('rules_system_check') || 'System check',
        value: systemCheckSatisfied
          ? t?.('rules_completed') || 'Completed'
          : t?.('rules_pending') || 'Pending',
        helper: systemCheckSatisfied
          ? t?.('rules_system_check_passed') || 'All prerequisites passed.'
          : t?.('rules_system_check_pending') || 'Finish the system check before starting.',
        tone: systemCheckSatisfied ? 'good' : 'warn',
      });
    }
    if (requirements.cameraRequired) {
      cards.push({
        label: t?.('rules_camera') || 'Camera',
        value: t?.('required') || 'Required',
        helper: t?.('rules_camera_helper') || 'Keep your webcam on.',
      });
    }
    if (requirements.micRequired) {
      cards.push({
        label: t?.('rules_microphone') || 'Microphone',
        value: t?.('required') || 'Required',
        helper: t?.('rules_mic_helper') || 'Your microphone is on.',
      });
    }
    if (requirements.screenRequired) {
      cards.push({
        label: t?.('rules_screen_recording') || 'Screen',
        value: t?.('required') || 'Required',
        helper: t?.('rules_screen_helper') || 'Your screen will be recorded.',
      });
    }
    if (requirements.fullscreenRequired) {
      cards.push({
        label: t?.('rules_fullscreen') || 'Fullscreen',
        value: t?.('rules_enforced') || 'Enforced',
        helper: t?.('rules_fullscreen_helper') || 'Exiting fullscreen may be flagged.',
      });
    }
    if (requirements.identityRequired) {
      cards.push({
        label: t?.('rules_identity') || 'Identity',
        value: t?.('required') || 'Required',
        helper: t?.('rules_identity_helper') || 'You will verify your identity.',
      });
    }
    return cards;
  }, [requirements, systemCheckSatisfied, t]);

  const loadRules = useCallback(async () => {
    setConfigLoading(true);
    setConfigError('');
    setError('');
    if (!testId) {
      setRules([]);
      setRequirements(getJourneyRequirements({}));
      setConfigError(t?.('rules_invalid_link') || 'Invalid link.');
      setConfigLoading(false);
      return;
    }
    try {
      const { data } = await getTest(testId);
      const configured = data?.settings?.rules;
      setRules(Array.isArray(configured) && configured.length > 0 ? configured : DEFAULT_RULES);
      setRequirements(getJourneyRequirements(data?.proctoring_config || {}));
    } catch (err) {
      setRules([]);
      setRequirements(getJourneyRequirements({}));
      setConfigError(readTestAccessError(err, t?.('rules_load_error') || 'Could not load rules.'));
    } finally {
      setConfigLoading(false);
    }
  }, [testId, t, DEFAULT_RULES]);

  useEffect(() => {
    void loadRules();
  }, [loadRules]);

  useEffect(() => {
    if (configLoading) return;
    const pending = consumeJourneyStartError(testId);
    if (pending) setError(pending);
  }, [configLoading, testId]);

  const handleStart = async () => {
    if (!systemCheckSatisfied) {
      setError(t?.('rules_complete_system_check') || 'Complete the system check first.');
      navigate(`/tests/${testId}/system-check`);
      return;
    }
    if (configLoading || configError) {
      setError(t?.('rules_not_ready') || 'Not ready yet.');
      return;
    }
    if (!agreed) {
      setError(t?.('rules_must_accept') || 'You must accept the rules.');
      return;
    }

    setStarting(true);
    setError('');
    try {
      let attemptId;
      try {
        attemptId = await resolveAttempt(testId);
      } catch (resolveErr) {
        setError(
          resolveErr?.response?.data?.detail ||
            resolveErr?.message ||
            t?.('rules_attempt_error') ||
            'Could not resolve attempt.',
        );
        setStarting(false);
        return;
      }

      if (requirements.identityRequired) {
        try {
          const { data: attemptData } = await getAttempt(attemptId);
          const identityOk = attemptData?.identity_verified || attemptData?.id_verified;
          const precheckDone = Boolean(attemptData?.precheck_passed_at);
          if (!identityOk || !precheckDone) {
            setAttemptId(attemptId);
            navigate(`/tests/${testId}/verify-identity`);
            return;
          }
        } catch {
          /* Proctoring WS will enforce if we cannot read it here. */
        }
      }

      setAttemptId(attemptId);
      setAttemptTestId(testId);

      if (requirements.fullscreenRequired && !document.fullscreenElement) {
        try {
          await document.documentElement.requestFullscreen();
        } catch {
          setError(t?.('rules_fullscreen_required') || 'Fullscreen is required.');
          setStarting(false);
          return;
        }
      }

      navigate(`/attempts/${attemptId}/take`, { state: { testId } });
    } catch (err) {
      setError(err?.response?.data?.detail || t?.('rules_start_failed') || 'Failed to start.');
    } finally {
      setStarting(false);
    }
  };

  const startLabel = starting
    ? t?.('rules_starting') || 'Starting…'
    : configLoading
      ? t?.('rules_loading_requirements') || 'Loading…'
      : !systemCheckSatisfied
        ? t?.('rules_complete_system_check_first') || 'Finish the system check first'
        : t?.('rules_start_test') || 'Start test';

  const backLabel =
    requirements.systemCheckRequired && !systemCheckSatisfied
      ? t?.('rules_back_to_system_check') || 'Back to system check'
      : t?.('rules_back_to_instructions') || 'Back to instructions';
  const backTo =
    requirements.systemCheckRequired && !systemCheckSatisfied
      ? `/tests/${testId}/system-check`
      : `/tests/${testId}`;

  return (
    <AppShell bare>
      <motion.div
        className="sb-rules"
        initial="hidden"
        animate="visible"
        variants={landCards}
      >
        <PageHead
          back
          backTo={backTo}
          eyebrow={t?.('rules_title') || 'Exam rules'}
          title={t?.('rules_subtitle') || 'Read carefully. Breaking a rule can end the attempt.'}
        />

        {configError ? (
          <div className="sb-rules__error" role="alert">
            <span>{configError}</span>
            <Button variant="ghost" size="sm" onClick={() => void loadRules()}>
              {t?.('rules_retry_loading') || 'Retry'}
            </Button>
          </div>
        ) : null}

        {error ? (
          <div className="sb-rules__error" role="alert">
            <span>{error}</span>
          </div>
        ) : null}

        {prereqCards.length > 0 ? (
          <section className="sb-rules__prereqs">
            {prereqCards.map((card, i) => (
              <motion.div key={card.label} custom={i} variants={fileIn}>
                <Card className={`sb-rules__prereq sb-rules__prereq--${card.tone || 'default'}`}>
                  <span className="sb-rules__prereq-label">{card.label}</span>
                  <span className="sb-rules__prereq-value">{card.value}</span>
                  <span className="sb-rules__prereq-helper">{card.helper}</span>
                </Card>
              </motion.div>
            ))}
          </section>
        ) : null}

        {requirements.systemCheckRequired && !systemCheckSatisfied ? (
          <Card className="sb-rules__warn">
            {t?.('rules_system_check_warning') ||
              'The system check has not been completed in this session.'}
          </Card>
        ) : null}

        <Card className="sb-rules__card">
          <Card.Head
            title={t?.('rules_title') || 'Rules'}
            subtitle={t?.('rules_subtitle') || 'Read carefully.'}
          />
          {rules.length > 0 ? (
            <ul className="sb-rules__list">
              {rules.map((rule, i) => (
                <li key={i}>
                  <span className="sb-rules__icon" aria-hidden="true">✕</span>
                  <span>{rule}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="sb-rules__warn-text">{t?.('rules_unavailable') || 'Rules unavailable.'}</p>
          )}

          <label className="sb-rules__agree">
            <input
              type="checkbox"
              checked={agreed}
              onChange={() => setAgreed(!agreed)}
              disabled={configLoading || Boolean(configError) || starting}
            />
            <span>{t?.('rules_agree_label') || 'I have read and agree to the rules.'}</span>
          </label>

          <div className="sb-rules__actions">
            <Button variant="ghost" onClick={() => navigate(backTo)}>
              {backLabel}
            </Button>
            <Button
              onClick={handleStart}
              disabled={
                !agreed ||
                starting ||
                configLoading ||
                Boolean(configError) ||
                !systemCheckSatisfied
              }
            >
              {startLabel}
            </Button>
          </div>
        </Card>
      </motion.div>
    </AppShell>
  );
}
