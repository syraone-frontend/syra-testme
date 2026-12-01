// SyraOne Verify Identity (DESIGN.md Stage 5d). Full rewrite of the
// identity capture step on the new shell. Preserves every piece of
// legacy camera + photo capture + upload + precheck submit — markup
// only. Routed at /tests/:testId/verify-identity (isTestJourneyMode
// strips the chrome; no Dock/TopBar).
import { useCallback, useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { useNavigate, useParams } from 'react-router-dom';
import { resolveAttempt } from '../../utils/journeyAttempt';
import { precheckAttempt } from '../../services/attempt.service';
import { getTest } from '../../services/test.service';
import { normalizeTest } from '../../utils/assessmentAdapters';
import { getJourneyRequirements } from '../../utils/proctoringRequirements';
import { clearAttemptId, setAttemptId } from '../../utils/attemptSession';
import { readTestAccessError } from '../../utils/testAccessError';
import { isValidIdToken } from '../../utils/idToken';
import useLanguage from '../../hooks/useLanguage';
import AppShell from '../../design/shell/AppShell';
import PageHead from '../../design/shell/PageHead';
import Card from '../../design/components/Card';
import Button from '../../design/components/Button';
import PillInput from '../../design/components/PillInput';
import { landCards, fileIn } from '../../design/motion';
import './VerifyIdentityPageSb.css';

const START_ERROR_STORAGE_PREFIX = 'journey_start_error:';
const ID_REASONS = ['ID_TEXT_MISSING_OR_INVALID', 'OCR_UNAVAILABLE_AND_MANUAL_ID_REQUIRED'];

function persistJourneyStartError(testId, message) {
  if (!message) return;
  try { sessionStorage.setItem(`${START_ERROR_STORAGE_PREFIX}${testId}`, message); } catch { /* storage full/unavailable — fall back to inline */ }
}

export default function VerifyIdentityPageSb() {
  const { testId } = useParams();
  const navigate = useNavigate();
  const { t } = useLanguage();

  const videoRef = useRef(null);
  const canvasRef = useRef(document.createElement('canvas'));
  const streamRef = useRef(null);
  const idInputRef = useRef(null);
  const idNumberRef = useRef(null);
  const pickerExitedFullscreenRef = useRef(false);

  const [selfie, setSelfie] = useState(null);
  const [idPhoto, setIdPhoto] = useState(null);
  const [idNumber, setIdNumber] = useState('');
  const [error, setError] = useState('');
  const [failureReasons, setFailureReasons] = useState([]);
  const [submitting, setSubmitting] = useState(false);
  const [lightingScore, setLightingScore] = useState(0);
  const [requirements, setRequirements] = useState(getJourneyRequirements({}));
  const [loadingConfig, setLoadingConfig] = useState(true);
  const [photoRetryNeeded, setPhotoRetryNeeded] = useState(false);
  const [needsManualId, setNeedsManualId] = useState(false);
  const [typedIdRejected, setTypedIdRejected] = useState(false);
  const [configResolved, setConfigResolved] = useState(false);
  const [fullscreenActive, setFullscreenActive] = useState(Boolean(document.fullscreenElement));
  const [fullscreenResumeNeeded, setFullscreenResumeNeeded] = useState(false);
  const [cameraReady, setCameraReady] = useState(false);

  // Fullscreen only enforced here when screen share isn't — screen share flow handles its own fullscreen later.
  const fullscreenRequiredHere = requirements.fullscreenRequired && !requirements.screenRequired;

  const idNumberInvalid = Boolean(idNumber.trim()) && !isValidIdToken(idNumber);
  const idFieldError = idNumberInvalid || (needsManualId && !idNumber.trim());

  const REASON_MESSAGES = {
    MIC_CHECK_FAILED: t?.('verify_reason_mic_failed') || 'Microphone check failed.',
    CAMERA_CHECK_FAILED: t?.('verify_reason_camera_failed') || 'Camera check failed.',
    FULLSCREEN_REQUIRED: t?.('verify_reason_fullscreen') || 'Fullscreen is required.',
    LOW_LIGHTING: t?.('verify_reason_low_lighting') || 'Lighting is too low.',
    FACE_MATCH_FAILED: t?.('verify_reason_face_mismatch') || 'Your selfie does not match your ID.',
    ID_TEXT_MISSING_OR_INVALID: t?.('verify_reason_id_text_missing') || 'ID number could not be read; type it.',
    OCR_UNAVAILABLE_AND_MANUAL_ID_REQUIRED: t?.('verify_reason_ocr_unavailable') || 'Automatic ID reading is unavailable; type it.',
    ID_IMAGE_TOO_SIMILAR_TO_SELFIE: t?.('verify_reason_id_too_similar') || 'Your ID image looks too similar to your selfie.',
    ID_CAPTURE_LOOKS_LIKE_SELFIE: t?.('verify_reason_id_looks_selfie') || 'The ID capture looks like a selfie.',
    ID_DOCUMENT_NOT_DETECTED: t?.('verify_reason_id_not_detected') || 'No ID document detected in that image.',
    IDENTITY_NOT_MATCHED: t?.('verify_reason_identity_not_matched') || 'Identity could not be verified.',
  };
  const toReasonText = (reason) => REASON_MESSAGES[reason] || (t?.('verify_reason_unknown') || 'Verification failed.');
  const idReasonText = (reason) => {
    if (typedIdRejected && reason === 'ID_TEXT_MISSING_OR_INVALID') return t?.('verify_reason_id_text_invalid') || 'The ID number you typed is invalid.';
    return toReasonText(reason);
  };

  const idReason = failureReasons.find((r) => ID_REASONS.includes(r));
  const visibleReasons = failureReasons.filter((r) => !ID_REASONS.includes(r));
  if (idReason) visibleReasons.push(idReason);

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    setCameraReady(false);
  }, []);

  const requestFullscreen = useCallback(async () => {
    if (!fullscreenRequiredHere) return true;
    if (document.fullscreenElement) {
      setFullscreenActive(true);
      setFullscreenResumeNeeded(false);
      pickerExitedFullscreenRef.current = false;
      return true;
    }
    const request = document.documentElement.requestFullscreen;
    if (!request) return false;
    try {
      await request.call(document.documentElement);
      setFullscreenActive(Boolean(document.fullscreenElement));
      setFullscreenResumeNeeded(false);
      pickerExitedFullscreenRef.current = false;
      return Boolean(document.fullscreenElement);
    } catch {
      setFullscreenActive(Boolean(document.fullscreenElement));
      return false;
    }
  }, [fullscreenRequiredHere]);

  const startCamera = useCallback(async () => {
    try {
      stopCamera();
      setCameraReady(false);
      const stream = await navigator.mediaDevices.getUserMedia({ video: true });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        if (videoRef.current.readyState >= 2) {
          setCameraReady(videoRef.current.videoWidth > 0 && videoRef.current.videoHeight > 0);
        }
      }
    } catch {
      setCameraReady(false);
      setError(t?.('verify_camera_access_error') || 'Could not access the camera.');
    }
  }, [stopCamera, t]);

  const openUploadPicker = useCallback((inputRef) => {
    pickerExitedFullscreenRef.current = fullscreenRequiredHere && Boolean(document.fullscreenElement);
    if (pickerExitedFullscreenRef.current) setFullscreenResumeNeeded(false);
    inputRef.current?.click();
  }, [fullscreenRequiredHere]);

  const loadRequirements = useCallback(async () => {
    setLoadingConfig(true);
    setError('');
    setConfigResolved(false);
    if (!testId) {
      setRequirements(getJourneyRequirements({ identity_required: true, camera_required: true, lighting_required: true }));
      setError(t?.('verify_invalid_link') || 'Invalid link.');
      setLoadingConfig(false);
      return;
    }
    try {
      const { data } = await getTest(testId);
      const normalized = normalizeTest(data);
      const nextRequirements = getJourneyRequirements(normalized?.proctoring_config || {});
      setRequirements(nextRequirements);
      setConfigResolved(true);
      if (!nextRequirements.identityRequired) {
        navigate(`/tests/${testId}/rules`, { replace: true });
        return;
      }
      await startCamera();
    } catch (err) {
      setRequirements(getJourneyRequirements({ identity_required: true, camera_required: true, lighting_required: true }));
      setError(readTestAccessError(err, t?.('verify_load_requirements_error') || 'Could not load the test requirements.'));
    } finally {
      setLoadingConfig(false);
    }
  }, [navigate, startCamera, testId, t]);

  useEffect(() => {
    void loadRequirements();
    return () => { stopCamera(); };
  }, [loadRequirements, stopCamera]);

  useEffect(() => {
    const onChange = () => {
      const active = Boolean(document.fullscreenElement);
      setFullscreenActive(active);
      if (!fullscreenRequiredHere) {
        setFullscreenResumeNeeded(false);
        pickerExitedFullscreenRef.current = false;
        return;
      }
      if (active) {
        setFullscreenResumeNeeded(false);
        pickerExitedFullscreenRef.current = false;
        return;
      }
      if (pickerExitedFullscreenRef.current) setFullscreenResumeNeeded(true);
    };
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, [fullscreenRequiredHere]);

  const capture = () => {
    const video = videoRef.current;
    if (!video || !streamRef.current || !cameraReady || video.videoWidth === 0 || video.videoHeight === 0) {
      setError(t?.('verify_camera_not_ready') || 'Camera is not ready.');
      return;
    }
    const canvas = canvasRef.current;
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext('2d').drawImage(video, 0, 0);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
    const data = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
    let sum = 0;
    for (let i = 0; i < data.length; i += 4) sum += (data[i] + data[i + 1] + data[i + 2]) / 3;
    setLightingScore(sum / (data.length / 4) / 255);
    setSelfie(dataUrl);
    setError('');
  };

  const captureId = () => {
    const video = videoRef.current;
    if (!video || !streamRef.current || !cameraReady || video.videoWidth === 0 || video.videoHeight === 0) {
      setError(t?.('verify_camera_not_ready') || 'Camera is not ready.');
      return;
    }
    const canvas = canvasRef.current;
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext('2d').drawImage(video, 0, 0);
    setIdPhoto(canvas.toDataURL('image/jpeg', 0.9));
    setError('');
    setPhotoRetryNeeded(false);
  };

  const readFileAsDataUrl = (file) => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error(t?.('verify_file_read_error') || 'Could not read the file.'));
    reader.readAsDataURL(file);
  });

  const handleUploadId = async (file) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setError(t?.('verify_invalid_image') || 'Please upload an image.');
      setFullscreenResumeNeeded(false);
      return;
    }
    if (fullscreenRequiredHere && !document.fullscreenElement) setFullscreenResumeNeeded(true);
    try {
      const dataUrl = await readFileAsDataUrl(file);
      setIdPhoto(dataUrl);
      setError('');
      setFailureReasons([]);
      setPhotoRetryNeeded(false);
      setNeedsManualId(false);
      setTypedIdRejected(false);
    } catch {
      setError(t?.('verify_load_id_error') || 'Could not load the ID image.');
    }
  };

  const retake = () => {
    setSelfie(null);
    setIdPhoto(null);
    setFailureReasons([]);
    setPhotoRetryNeeded(false);
    setNeedsManualId(false);
    setTypedIdRejected(false);
    setError('');
    void startCamera();
  };

  const focusIdNumber = () => {
    const input = idNumberRef.current;
    if (!input) return;
    input.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
    input.focus();
  };

  const transportErrorMessage = (e) => {
    if (e.isTimeout || e.code === 'ECONNABORTED') return t?.('verify_timeout_error') || 'The request timed out.';
    if (!e.response) return t?.('verify_network_error') || 'Network error.';
    const status = e.response.status;
    if (status >= 500 && status !== 503) return t?.('verify_server_error') || 'Server error. Try again.';
    return null;
  };

  const submitPrecheck = async ({ retried }) => {
    setSubmitting(true);
    setError('');
    setFailureReasons([]);
    setPhotoRetryNeeded(false);
    try {
      let attemptId;
      try {
        attemptId = await resolveAttempt(testId);
      } catch (resolveErr) {
        if (resolveErr.isCanceled) return;
        const resolveDetail = resolveErr.response?.data?.detail;
        if (resolveErr.response?.status === 400 && typeof resolveDetail === 'string' && resolveDetail) {
          persistJourneyStartError(testId, resolveDetail);
          navigate(`/tests/${testId}/rules`, { replace: true });
          return;
        }
        setError(transportErrorMessage(resolveErr) || resolveDetail || (t?.('verify_identity_failed') || 'Identity check failed.'));
        return;
      }
      setAttemptId(attemptId);
      const flags = JSON.parse(sessionStorage.getItem('precheck_flags') || '{}');
      const payload = {
        selfie_b64: selfie,
        id_b64: idPhoto,
        lighting_score: flags.lighting_score ?? lightingScore,
        mic_ok: flags.mic_ok ?? !requirements.micRequired,
        cam_ok: flags.cam_ok ?? Boolean(selfie),
        fs_ok: !fullscreenRequiredHere || Boolean(document.fullscreenElement),
        id_text: idNumber.trim() || undefined,
        test_pass: false,
      };
      const { data } = await precheckAttempt(attemptId, payload);
      if (!data.all_pass) {
        const reasons = Array.isArray(data.failure_reasons) ? data.failure_reasons : [];
        setFailureReasons(reasons);
        setError(t?.('verify_verification_failed') || 'Verification failed.');
        const idRequested = reasons.some((r) => ID_REASONS.includes(r));
        setNeedsManualId(idRequested);
        setTypedIdRejected(Boolean(payload.id_text) && reasons.includes('ID_TEXT_MISSING_OR_INVALID'));
        if (idRequested) focusIdNumber();
        return;
      }
      if (streamRef.current) streamRef.current.getTracks().forEach((track) => track.stop());
      navigate(`/tests/${testId}/rules`);
    } catch (e) {
      if (e.isCanceled) return;
      const status = e.response?.status;
      const detail = e.response?.data?.detail || '';
      setFailureReasons([]);
      if (status === 409) {
        if (!retried) {
          clearAttemptId();
          return await submitPrecheck({ retried: true });
        }
        setError(t?.('verify_attempt_restarted') || 'Your attempt was restarted — please try again.');
        return;
      }
      if (status === 400) {
        setError(`${detail || (t?.('verify_identity_failed') || 'Identity check failed.')} ${t?.('verify_retake_hint') || 'Retake the photos and try again.'}`);
        setPhotoRetryNeeded(true);
        return;
      }
      setError(transportErrorMessage(e) || detail || (t?.('verify_identity_failed') || 'Identity check failed.'));
    } finally {
      setSubmitting(false);
    }
  };

  const confirm = async () => {
    if (submitting) return;
    if (!configResolved) { setError(t?.('verify_config_not_loaded') || 'Requirements not loaded yet.'); return; }
    if (!requirements.identityRequired) { navigate(`/tests/${testId}/rules`, { replace: true }); return; }
    if (!selfie || !idPhoto) { setError(t?.('verify_selfie_id_required') || 'Capture a selfie and an ID image.'); return; }
    if (fullscreenRequiredHere && !document.fullscreenElement) {
      setFullscreenResumeNeeded(true);
      setError(t?.('verify_return_fullscreen') || 'Return to fullscreen before continuing.');
      return;
    }
    if (idNumberInvalid) { focusIdNumber(); return; }
    await submitPrecheck({ retried: false });
  };

  const requirementRows = [
    {
      label: t?.('verify_identity_check') || 'Identity check',
      value: requirements.identityRequired ? (t?.('required') || 'Required') : (t?.('verify_skipped') || 'Skipped'),
      ok: !requirements.identityRequired || Boolean(selfie && idPhoto),
    },
    {
      label: t?.('verify_camera_label') || 'Camera',
      value: requirements.cameraRequired ? (t?.('required') || 'Required') : (t?.('optional') || 'Optional'),
      ok: !requirements.cameraRequired || cameraReady,
    },
    {
      label: t?.('verify_lighting_label') || 'Lighting',
      value: requirements.lightingRequired ? `${Math.round(lightingScore * 100)}% ${t?.('verify_live') || 'live'}` : (t?.('verify_not_enforced') || 'Not enforced'),
      ok: !requirements.lightingRequired || lightingScore >= 0.3,
    },
    {
      label: t?.('verify_id_number_label') || 'ID number',
      value: idNumber.trim() ? (t?.('verify_entered_manually') || 'Typed') : needsManualId ? (t?.('required') || 'Required') : (t?.('verify_auto_detection') || 'Auto'),
      ok: !needsManualId || Boolean(idNumber.trim() && !idNumberInvalid),
    },
  ];

  return (
    <AppShell bare>
      <motion.div className="sb-verify" initial="hidden" animate="visible" variants={landCards}>
        <PageHead
          back
          backTo={`/tests/${testId}/system-check`}
          eyebrow={t?.('verify_title') || 'Verify your identity'}
          title={t?.('verify_subtitle') || 'Take a selfie and capture your ID.'}
        />

        {loadingConfig ? <div className="sb-verify__info" role="status">{t?.('verify_loading_requirements') || 'Loading requirements…'}</div> : null}
        {error ? <div className="sb-verify__error" role="alert">{error}</div> : null}
        {!loadingConfig && fullscreenRequiredHere && (!fullscreenActive || fullscreenResumeNeeded) ? (
          <div className="sb-verify__warn">
            <span>{t?.('verify_fullscreen_picker_warning') || 'Fullscreen was interrupted by the file picker.'}</span>
            <Button variant="ghost" size="sm" onClick={() => void requestFullscreen()} disabled={submitting}>
              {t?.('verify_return_to_fullscreen') || 'Return to fullscreen'}
            </Button>
          </div>
        ) : null}
        {!loadingConfig && !configResolved ? (
          <div className="sb-verify__warn">
            <Button variant="ghost" size="sm" onClick={() => void loadRequirements()}>
              {t?.('verify_reload_requirements') || 'Reload requirements'}
            </Button>
          </div>
        ) : null}

        <motion.div variants={fileIn}>
          <Card className="sb-verify__req">
            <div className="sb-verify__req-grid">
              {requirementRows.map((r) => (
                <div key={r.label} className={`sb-verify__req-row ${r.ok ? 'is-ok' : ''}`}>
                  <span className="sb-verify__req-label">{r.label}</span>
                  <span className="sb-verify__req-value">{r.value}</span>
                </div>
              ))}
            </div>
          </Card>
        </motion.div>

        {visibleReasons.length > 0 ? (
          <motion.ul className="sb-verify__reasons" variants={fileIn}>
            {visibleReasons.map((reason) => <li key={reason}>{idReasonText(reason)}</li>)}
          </motion.ul>
        ) : null}

        <motion.div variants={fileIn}>
          <Card className="sb-verify__card">
            <div className="sb-verify__layout">
              <div className="sb-verify__cam-col">
                <div className="sb-verify__video-wrap">
                  <video
                    ref={videoRef}
                    className="sb-verify__video"
                    autoPlay
                    muted
                    playsInline
                    onLoadedMetadata={() => setCameraReady(true)}
                    onEmptied={() => setCameraReady(false)}
                  />
                  <div className="sb-verify__face-guide" />
                </div>
                <div className="sb-verify__previews">
                  {selfie ? (
                    <div className="sb-verify__preview">
                      <span className="sb-verify__preview-tag">{t?.('verify_selfie_tag') || 'Selfie'}</span>
                      <img src={selfie} alt={t?.('verify_selfie_tag') || 'Selfie'} />
                    </div>
                  ) : null}
                  {idPhoto ? (
                    <div className="sb-verify__preview">
                      <span className="sb-verify__preview-tag">{t?.('verify_id_tag') || 'ID'}</span>
                      <img src={idPhoto} alt={t?.('verify_id_tag') || 'ID'} />
                    </div>
                  ) : null}
                </div>
              </div>

              <div className="sb-verify__ctrl-col">
                <div className="sb-verify__capture-btns">
                  <Button variant="ghost" size="sm" onClick={capture} disabled={loadingConfig || submitting || !configResolved || !cameraReady}>
                    {t?.('verify_capture_selfie') || 'Capture selfie'}
                  </Button>
                  <Button variant="ghost" size="sm" onClick={captureId} disabled={loadingConfig || submitting || !configResolved || !cameraReady}>
                    {t?.('verify_capture_id') || 'Capture ID'}
                  </Button>
                  <Button
                    variant={photoRetryNeeded ? 'default' : 'ghost'}
                    size="sm"
                    onClick={() => openUploadPicker(idInputRef)}
                    disabled={loadingConfig || submitting || !configResolved}
                  >
                    {t?.('verify_upload_id') || 'Upload ID'}
                  </Button>
                </div>

                {configResolved && !cameraReady ? (
                  <p className="sb-verify__helper">{t?.('verify_camera_helper') || 'Allow camera access, then try again.'}</p>
                ) : null}

                <div className="sb-verify__checklist">
                  <div className={`sb-verify__check ${selfie ? 'is-ready' : ''}`}>
                    <span>{t?.('verify_selfie_label') || 'Selfie'}</span>
                    <span>{selfie ? (t?.('verify_ready') || 'Ready') : (t?.('verify_missing') || 'Missing')}</span>
                  </div>
                  <div className={`sb-verify__check ${idPhoto ? 'is-ready' : ''}`}>
                    <span>{t?.('verify_id_image_label') || 'ID image'}</span>
                    <span>{idPhoto ? (t?.('verify_ready') || 'Ready') : (t?.('verify_missing') || 'Missing')}</span>
                  </div>
                  <div className={`sb-verify__check ${idNumber.trim() ? 'is-ready' : ''}`}>
                    <span>{t?.('verify_manual_id_label') || 'ID number'}</span>
                    <span>
                      {idNumber.trim()
                        ? (t?.('verify_provided') || 'Provided')
                        : needsManualId
                          ? (t?.('required') || 'Required')
                          : (t?.('verify_optional_label') || 'Optional')}
                    </span>
                  </div>
                </div>

                <div className="sb-verify__id-field">
                  <PillInput
                    label={t?.('verify_id_number_label') || 'ID number'}
                    ref={idNumberRef}
                    value={idNumber}
                    onChange={(e) => setIdNumber(e.target.value)}
                    placeholder={t?.('verify_id_placeholder') || 'Enter your national/student ID'}
                    aria-invalid={idFieldError}
                  />
                  {idNumberInvalid ? <p className="sb-verify__helper sb-verify__helper--bad">{t?.('verify_id_number_invalid_hint') || 'ID must be letters and numbers only.'}</p> : null}
                  <p className="sb-verify__helper">{t?.('verify_id_manual_hint') || 'Only needed if the automatic reader cannot find a number.'}</p>
                </div>

                <div className="sb-verify__actions">
                  <Button variant="ghost" onClick={() => navigate(`/tests/${testId}/system-check`)} disabled={submitting || loadingConfig}>
                    {t?.('verify_back_to_system_check') || 'Back'}
                  </Button>
                  <Button variant="ghost" onClick={retake} disabled={submitting || !configResolved}>
                    {t?.('verify_retake_photos') || 'Retake'}
                  </Button>
                  <Button
                    onClick={confirm}
                    disabled={submitting || loadingConfig || !configResolved || !selfie || !idPhoto || (fullscreenRequiredHere && !fullscreenActive)}
                  >
                    {submitting ? (t?.('verify_verifying') || 'Verifying…') : (t?.('verify_confirm_continue') || 'Confirm and continue')}
                  </Button>
                </div>
              </div>
            </div>

            <input
              ref={idInputRef}
              type="file"
              accept="image/*"
              className="sb-verify__file-input"
              aria-label={t?.('verify_upload_id_aria') || 'Upload an image of your ID'}
              onChange={(e) => {
                void handleUploadId(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
          </Card>
        </motion.div>
      </motion.div>
    </AppShell>
  );
}
