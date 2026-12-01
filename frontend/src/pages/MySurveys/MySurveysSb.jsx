// SyraOne MySurveys (DESIGN.md Stage 4b cont). Learner-facing — each
// pending survey renders as a Card; answers persist per-survey in local
// state; submit calls the existing survey.service.submitResponse.
import { useEffect, useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import { listSurveys, submitResponse } from '../../services/survey.service';
import useLanguage from '../../hooks/useLanguage';
import useAuth from '../../hooks/useAuth';
import AppShell from '../../design/shell/AppShell';
import Dock from '../../design/shell/Dock';
import TopBar from '../../design/shell/TopBar';
import PageHead from '../../design/shell/PageHead';
import Card from '../../design/components/Card';
import Button from '../../design/components/Button';
import PillInput from '../../design/components/PillInput';
import IconButton from '../../design/components/IconButton';
import {
  LEARNER_DOCK_ITEMS,
  LEARNER_TOPBAR_TABS,
} from '../../design/shell/learnerNav';
import { landCards, fileIn } from '../../design/motion';
import './MySurveysSb.css';

function normalizeType(t) {
  if (t === 'MULTI') return 'MULTI_SELECT';
  if (t === 'TRUEFALSE') return 'BOOLEAN';
  return t || 'TEXT';
}

export default function MySurveysSb() {
  const { t } = useLanguage();
  const { logout } = useAuth();
  const [surveys, setSurveys] = useState([]);
  const [answers, setAnswers] = useState({});
  const [submitted, setSubmitted] = useState({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [submittingId, setSubmittingId] = useState('');

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      const { data } = await listSurveys();
      setSurveys(data || []);
    } catch {
      setSurveys([]);
      setError(t?.('surveys_load_error') || 'Could not load surveys.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void load(); }, []);

  async function send(surveyId) {
    if (submitted[surveyId]) return;
    setSubmittingId(surveyId);
    setError('');
    setNotice('');
    try {
      await submitResponse(surveyId, answers[surveyId] || {});
      setSubmitted((s) => ({ ...s, [surveyId]: true }));
      setNotice(t?.('surveys_response_submitted') || 'Thanks — response submitted.');
    } catch (e) {
      const detail = e?.response?.data?.detail || '';
      if (detail === 'Already responded') {
        setSubmitted((s) => ({ ...s, [surveyId]: true }));
        setNotice(t?.('surveys_already_submitted') || 'You already responded.');
      } else {
        setError(detail || t?.('survey_submit_failed') || 'Submit failed.');
      }
    } finally {
      setSubmittingId('');
    }
  }

  const setAnswer = (surveyId, qId, value) =>
    setAnswers((a) => ({ ...a, [surveyId]: { ...(a[surveyId] || {}), [qId]: value } }));

  const toggleMulti = (surveyId, qId, option) =>
    setAnswers((a) => {
      const current = a[surveyId]?.[qId] || [];
      const next = Array.isArray(current) ? current : [];
      const after = next.includes(option) ? next.filter((v) => v !== option) : [...next, option];
      return { ...a, [surveyId]: { ...(a[surveyId] || {}), [qId]: after } };
    });

  const submittedCount = useMemo(
    () => Object.values(submitted).filter(Boolean).length,
    [submitted],
  );

  return (
    <AppShell>
      <Dock items={LEARNER_DOCK_ITEMS} />
      <TopBar
        tabs={LEARNER_TOPBAR_TABS}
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
        eyebrow={t?.('surveys_title') || 'My surveys'}
        title={`${surveys.length} ${surveys.length === 1 ? 'survey' : 'surveys'}`}
        stats={[{ label: 'Submitted', value: submittedCount }]}
      />

      {error ? (
        <div className="sb-mysurveys__alert sb-mysurveys__alert--error" role="alert">
          <span>{error}</span>
          <Button variant="ghost" size="sm" onClick={() => void load()}>{t?.('retry') || 'Retry'}</Button>
        </div>
      ) : null}
      {notice ? <div className="sb-mysurveys__alert sb-mysurveys__alert--ok" role="status">{notice}</div> : null}

      {loading ? (
        <p className="sb-mysurveys__hint">{t?.('surveys_loading') || 'Loading…'}</p>
      ) : surveys.length === 0 ? (
        <section className="sb-mysurveys__empty">
          <h3>{t?.('surveys_none') || 'No surveys assigned.'}</h3>
        </section>
      ) : (
        <motion.div
          className="sb-mysurveys__list"
          initial="hidden"
          animate="visible"
          variants={landCards}
        >
          {surveys.map((s, i) => {
            const isSubmitted = submitted[s.id];
            return (
              <motion.div key={s.id} custom={i} variants={fileIn}>
                <Card className={`sb-mysurveys__card ${isSubmitted ? 'is-submitted' : ''}`}>
                  <Card.Head
                    title={s.title}
                    subtitle={isSubmitted ? (t?.('surveys_submitted_label') || 'Already submitted') : s.description || null}
                  />
                  <ol className="sb-mysurveys__questions">
                    {(s.questions || []).map((q) => {
                      const type = normalizeType(q.question_type);
                      const answer = answers[s.id]?.[q.id];
                      return (
                        <li key={q.id} className="sb-mysurveys__question">
                          <span className="sb-mysurveys__q-label">{q.text}</span>
                          {type === 'TEXT' ? (
                            <PillInput
                              value={answer || ''}
                              onChange={(e) => setAnswer(s.id, q.id, e.target.value)}
                              placeholder="Your answer…"
                              disabled={isSubmitted}
                            />
                          ) : type === 'BOOLEAN' ? (
                            <div className="sb-mysurveys__choices">
                              {['Yes', 'No'].map((opt) => (
                                <label key={opt} className={`sb-mysurveys__choice ${answer === opt ? 'is-selected' : ''}`}>
                                  <input
                                    type="radio"
                                    name={`${s.id}-${q.id}`}
                                    value={opt}
                                    checked={answer === opt}
                                    onChange={() => setAnswer(s.id, q.id, opt)}
                                    disabled={isSubmitted}
                                  />
                                  {opt}
                                </label>
                              ))}
                            </div>
                          ) : (
                            <div className="sb-mysurveys__choices">
                              {(q.options || []).map((opt) => {
                                const selected = type === 'MULTI_SELECT'
                                  ? Array.isArray(answer) && answer.includes(opt)
                                  : answer === opt;
                                return (
                                  <label key={opt} className={`sb-mysurveys__choice ${selected ? 'is-selected' : ''}`}>
                                    <input
                                      type={type === 'MULTI_SELECT' ? 'checkbox' : 'radio'}
                                      name={`${s.id}-${q.id}`}
                                      value={opt}
                                      checked={selected}
                                      onChange={() => {
                                        if (type === 'MULTI_SELECT') toggleMulti(s.id, q.id, opt);
                                        else setAnswer(s.id, q.id, opt);
                                      }}
                                      disabled={isSubmitted}
                                    />
                                    {opt}
                                  </label>
                                );
                              })}
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ol>
                  <div className="sb-mysurveys__actions">
                    <Button
                      onClick={() => void send(s.id)}
                      disabled={isSubmitted || submittingId === s.id}
                    >
                      {isSubmitted
                        ? (t?.('surveys_submitted_label') || 'Submitted')
                        : submittingId === s.id
                          ? (t?.('submitting') || 'Submitting…')
                          : (t?.('surveys_submit') || 'Submit response')}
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
