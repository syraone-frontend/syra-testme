// SyraOne Question Pool Detail (DESIGN.md Stage 5e). Full rewrite of
// the pool drill-down on the new shell: pool meta + inline edit + list
// of questions with modal create/edit/delete. Reuses adminApi.getQuestionPool
// / getPoolQuestions / updateQuestionPool / createPoolQuestion /
// updatePoolQuestion / deletePoolQuestion unchanged; the two legacy
// helper components (QuestionImageUpload, QuestionTypeFields) are kept
// in place for the question form body.
import { useEffect, useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import { useParams } from 'react-router-dom';
import { adminApi } from '../../../services/admin.service';
import useAuth from '../../../hooks/useAuth';
import useLanguage from '../../../hooks/useLanguage';
import AppShell from '../../../design/shell/AppShell';
import Dock from '../../../design/shell/Dock';
import TopBar from '../../../design/shell/TopBar';
import PageHead from '../../../design/shell/PageHead';
import Card from '../../../design/components/Card';
import Button from '../../../design/components/Button';
import PillInput from '../../../design/components/PillInput';
import IconButton from '../../../design/components/IconButton';
import Modal from '../../../design/components/Modal';
import QuestionImageUpload from '../../../components/QuestionImageUpload/QuestionImageUpload';
import QuestionTypeFields from '../../../components/QuestionTypeFields/QuestionTypeFields';
import { ADMIN_DOCK_ITEMS, ADMIN_TOPBAR_TABS } from '../../../design/shell/adminNav';
import { landCards, fileIn } from '../../../design/motion';
import {
  normalizeQuestionType,
  emptyAnswerState,
  questionToAnswerState,
  answerStateToPayload,
  validateAnswerState,
} from '../../../utils/questionPayload';
import './QuestionPoolDetailSb.css';

const POOL_QUESTION_TYPES = [
  { value: 'MCQ',         labelKey: 'question_type_mcq' },
  { value: 'MULTI',       labelKey: 'admin_wizard_qtype_multiple_choice' },
  { value: 'TRUEFALSE',   labelKey: 'question_type_truefalse' },
  { value: 'TEXT',        labelKey: 'question_type_short_answer' },
  { value: 'ORDERING',    labelKey: 'admin_wizard_qtype_ordering' },
  { value: 'FILLINBLANK', labelKey: 'admin_wizard_qtype_fill_blanks' },
  { value: 'MATCHING',    labelKey: 'admin_wizard_qtype_matching' },
];

const blankQuestion = (questionType = 'MCQ') => ({
  text: '',
  question_type: questionType,
  answer: emptyAnswerState(questionType),
  image_url: null,
});

function resolveError(err, fallback) {
  if (err?.userMessage) return err.userMessage;
  const detail = err?.response?.data?.detail;
  if (typeof detail === 'string') return detail;
  return fallback;
}

export default function QuestionPoolDetailSb() {
  const { t } = useLanguage();
  const { id } = useParams();
  const { user, logout } = useAuth();
  const isAdmin = user?.role === 'ADMIN';
  const currentUserId = String(user?.id || '');

  const [pool, setPool] = useState(null);
  const [poolForm, setPoolForm] = useState({ name: '', description: '' });
  const [editingPool, setEditingPool] = useState(false);
  const [savingPool, setSavingPool] = useState(false);

  const [questions, setQuestions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [questionModal, setQuestionModal] = useState(null);
  const [form, setForm] = useState(blankQuestion());
  const [saving, setSaving] = useState(false);
  const [deleteConfirmId, setDeleteConfirmId] = useState(null);
  const [deleteBusyId, setDeleteBusyId] = useState(null);

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      const [poolResult, questionsResult] = await Promise.allSettled([
        adminApi.getQuestionPool(id),
        adminApi.getPoolQuestions(id),
      ]);

      if (poolResult.status === 'fulfilled') {
        setPool(poolResult.value.data);
        setPoolForm({
          name: poolResult.value.data?.name || '',
          description: poolResult.value.data?.description || '',
        });
      } else {
        setPool(null);
        throw poolResult.reason;
      }

      if (questionsResult.status === 'fulfilled') {
        setQuestions(questionsResult.value.data || []);
      } else {
        setQuestions([]);
        setError(resolveError(questionsResult.reason, t('admin_pool_detail_load_questions_error')));
      }
    } catch (err) {
      setPool(null);
      setQuestions([]);
      setError(resolveError(err, t('admin_pool_detail_load_error')));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void load(); }, [id]);

  const canManagePool = isAdmin || String(pool?.created_by_id || '') === currentUserId;

  const openCreate = () => {
    setForm(blankQuestion());
    setQuestionModal({ mode: 'create' });
    setError('');
    setNotice('');
  };

  const openEdit = (question) => {
    const questionType = normalizeQuestionType(question?.question_type || question?.type);
    setForm({
      text: question?.text || '',
      question_type: questionType,
      answer: questionToAnswerState(question),
      image_url: question?.image_url ?? null,
    });
    setQuestionModal({ mode: 'edit', id: question.id });
    setError('');
    setNotice('');
  };

  const closeQuestionModal = () => {
    if (saving) return;
    setQuestionModal(null);
  };

  const submitQuestion = async (event) => {
    event?.preventDefault?.();
    setError('');
    const validationKey = validateAnswerState(form.question_type, form.answer);
    if (validationKey) { setError(t(validationKey)); return; }
    setSaving(true);
    try {
      const { options, correct_answer } = answerStateToPayload(form.question_type, form.answer);
      const payload = {
        text: form.text,
        question_type: form.question_type,
        correct_answer,
        options,
        image_url: form.image_url || null,
      };
      if (questionModal?.mode === 'edit') {
        await adminApi.updatePoolQuestion(id, questionModal.id, payload);
        setNotice(t('admin_pool_detail_question_updated'));
      } else {
        await adminApi.createPoolQuestion(id, payload);
        setNotice(t('admin_pool_detail_question_added'));
      }
      setQuestionModal(null);
      setForm(blankQuestion());
      await load();
    } catch (err) {
      setError(resolveError(err, t('admin_pool_detail_save_question_error')));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (questionId) => {
    if (deleteConfirmId !== questionId) { setDeleteConfirmId(questionId); return; }
    setDeleteBusyId(questionId);
    setDeleteConfirmId(null);
    setError('');
    try {
      await adminApi.deletePoolQuestion(id, questionId);
      setNotice(t('admin_pool_detail_question_deleted'));
      await load();
    } catch (err) {
      setError(resolveError(err, t('admin_pool_detail_delete_question_error')));
    } finally {
      setDeleteBusyId(null);
    }
  };

  const savePool = async () => {
    if (!poolForm.name.trim()) return;
    setSavingPool(true);
    setError('');
    try {
      await adminApi.updateQuestionPool(id, {
        name: poolForm.name.trim(),
        description: poolForm.description.trim(),
      });
      setEditingPool(false);
      setNotice(t('admin_pool_detail_pool_saved'));
      await load();
    } catch (err) {
      setError(resolveError(err, t('admin_pool_detail_save_pool_error')));
    } finally {
      setSavingPool(false);
    }
  };

  const typeLabel = (qt) => {
    const normalized = normalizeQuestionType(qt);
    const match = POOL_QUESTION_TYPES.find((pt) => pt.value === normalized);
    return match ? t(match.labelKey) : normalized;
  };

  const totalQuestions = useMemo(() => questions.length, [questions]);

  return (
    <AppShell>
      <Dock items={ADMIN_DOCK_ITEMS} />
      <TopBar tabs={ADMIN_TOPBAR_TABS} tools={<>
        <IconButton aria-label="Refresh" onClick={() => void load()}><span aria-hidden="true">↻</span></IconButton>
        <IconButton aria-label="Sign out" onClick={logout}><span aria-hidden="true">⇥</span></IconButton>
      </>} />

      <PageHead
        back
        backTo="/admin/question-pools"
        eyebrow={t('admin_pool_detail_title')}
        title={pool?.name || (loading ? '…' : t('admin_pool_detail_not_available'))}
        stats={pool ? [{ label: t('admin_pool_detail_question_count'), value: totalQuestions }] : []}
        actions={canManagePool && pool ? (
          <>
            <Button
              variant="ghost"
              onClick={() => {
                setEditingPool((v) => !v);
                setPoolForm({ name: pool?.name || '', description: pool?.description || '' });
              }}
            >
              {editingPool ? t('admin_pool_detail_cancel_pool_edit') : t('admin_pool_detail_edit_pool')}
            </Button>
            <Button onClick={openCreate}>{t('admin_pool_detail_add_question')}</Button>
          </>
        ) : null}
      />

      {error ? (
        <div className="sb-poold__alert sb-poold__alert--error" role="alert">
          <span>{error}</span>
          <Button variant="ghost" size="sm" onClick={() => void load()}>{t('retry')}</Button>
        </div>
      ) : null}
      {notice ? <div className="sb-poold__alert sb-poold__alert--ok" role="status">{notice}</div> : null}
      {loading ? <p className="sb-poold__hint">{t('admin_pool_detail_loading')}</p> : null}
      {!loading && !canManagePool && pool ? <p className="sb-poold__hint">{t('admin_pool_detail_read_only')}</p> : null}

      {!loading && editingPool && pool ? (
        <motion.div initial="hidden" animate="visible" variants={fileIn}>
          <Card className="sb-poold__card">
            <h3 className="sb-poold__section-title">{t('admin_pool_detail_pool_details')}</h3>
            <div className="sb-poold__form">
              <PillInput
                label={t('name')}
                value={poolForm.name}
                onChange={(e) => setPoolForm((c) => ({ ...c, name: e.target.value }))}
                disabled={savingPool}
              />
              <label className="sb-poold__field">
                <span className="sb-poold__field-label">{t('description')}</span>
                <textarea
                  className="sb-poold__textarea"
                  rows={3}
                  value={poolForm.description}
                  onChange={(e) => setPoolForm((c) => ({ ...c, description: e.target.value }))}
                  disabled={savingPool}
                />
              </label>
              <div className="sb-poold__form-actions">
                <Button variant="ghost" onClick={() => setEditingPool(false)} disabled={savingPool}>{t('cancel')}</Button>
                <Button onClick={() => void savePool()} disabled={savingPool || !poolForm.name.trim()}>
                  {savingPool ? t('saving') : t('admin_pool_detail_save_pool')}
                </Button>
              </div>
            </div>
          </Card>
        </motion.div>
      ) : null}

      {!loading && pool ? (
        <motion.div initial="hidden" animate="visible" variants={landCards}>
          {pool.description ? (
            <motion.div variants={fileIn}>
              <Card className="sb-poold__meta-card">
                <span className="sb-poold__meta-label">{t('description')}</span>
                <p className="sb-poold__meta-value">{pool.description}</p>
              </Card>
            </motion.div>
          ) : null}

          <div className="sb-poold__list">
            {questions.length === 0 ? (
              <motion.div variants={fileIn}>
                <Card className="sb-poold__empty">
                  <h4>{t('admin_pool_detail_no_questions')}</h4>
                </Card>
              </motion.div>
            ) : questions.map((question, index) => (
              <motion.div key={question.id} variants={fileIn}>
                <Card className="sb-poold__q-card">
                  <div className="sb-poold__q-head">
                    <div className="sb-poold__q-head-l">
                      <span className="sb-poold__q-num">Q{index + 1}</span>
                      <span className="sb-poold__q-type">{typeLabel(question.question_type)}</span>
                    </div>
                    {canManagePool ? (
                      <div className="sb-poold__q-actions">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => openEdit(question)}
                          disabled={deleteBusyId === question.id}
                        >
                          {t('edit')}
                        </Button>
                        {deleteConfirmId === question.id ? (
                          <>
                            <Button
                              variant="danger"
                              size="sm"
                              onClick={() => void handleDelete(question.id)}
                              disabled={deleteBusyId === question.id}
                            >
                              {deleteBusyId === question.id ? t('admin_pool_detail_deleting') : t('confirm')}
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => setDeleteConfirmId(null)}
                              disabled={deleteBusyId === question.id}
                            >
                              {t('cancel')}
                            </Button>
                          </>
                        ) : (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => void handleDelete(question.id)}
                            disabled={deleteBusyId === question.id}
                          >
                            {t('delete')}
                          </Button>
                        )}
                      </div>
                    ) : null}
                  </div>
                  <div className="sb-poold__q-text">{question.text}</div>
                  {question.correct_answer ? (
                    <div className="sb-poold__q-answer">
                      <span className="sb-poold__q-answer-label">{t('admin_pool_detail_correct_answer')}</span>
                      <span>{question.correct_answer}</span>
                    </div>
                  ) : null}
                </Card>
              </motion.div>
            ))}
          </div>
        </motion.div>
      ) : null}

      <Modal
        open={Boolean(questionModal)}
        onClose={closeQuestionModal}
        title={questionModal?.mode === 'edit' ? t('admin_pool_detail_edit_question') : t('admin_pool_detail_new_question')}
        width="640px"
        footer={<>
          <Button variant="ghost" onClick={closeQuestionModal} disabled={saving}>{t('cancel')}</Button>
          <Button onClick={submitQuestion} disabled={saving}>
            {saving ? t('saving') : questionModal?.mode === 'edit' ? t('update') : t('admin_pool_detail_add_question')}
          </Button>
        </>}
      >
        <form onSubmit={submitQuestion} className="sb-poold__form">
          <label className="sb-poold__field">
            <span className="sb-poold__field-label">{t('admin_pool_detail_question_text')}</span>
            <textarea
              className="sb-poold__textarea"
              rows={3}
              value={form.text}
              onChange={(e) => setForm((c) => ({ ...c, text: e.target.value }))}
              required
              disabled={saving}
            />
          </label>

          <QuestionImageUpload
            value={form.image_url}
            onChange={(url) => setForm((c) => ({ ...c, image_url: url }))}
            disabled={saving}
            t={t}
          />

          <label className="sb-poold__field">
            <span className="sb-poold__field-label">{t('type')}</span>
            <select
              className="sb-poold__select"
              value={form.question_type}
              onChange={(e) => setForm((c) => ({
                text: c.text,
                image_url: c.image_url,
                question_type: e.target.value,
                answer: emptyAnswerState(e.target.value),
              }))}
              disabled={saving}
            >
              {POOL_QUESTION_TYPES.map((type) => (
                <option key={type.value} value={type.value}>{t(type.labelKey)}</option>
              ))}
            </select>
          </label>

          <QuestionTypeFields
            type={form.question_type}
            state={form.answer}
            onChange={(answer) => setForm((c) => ({ ...c, answer }))}
            disabled={saving}
            t={t}
          />
        </form>
      </Modal>
    </AppShell>
  );
}
