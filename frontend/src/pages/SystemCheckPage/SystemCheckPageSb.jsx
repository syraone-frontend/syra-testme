// SyraOne System Check (DESIGN.md Stage 5d). Full rewrite of the
// proctoring preflight on the new shell. Preserves every piece of the
// legacy capture logic (camera + mic + screen + fullscreen + lighting
// refs/effects) — only the markup is rebuilt. Routed at
// /tests/:testId/system-check (isTestJourneyMode strips the chrome;
// no Dock/TopBar here).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { useParams, useNavigate } from 'react-router-dom';
import { getTest } from '../../services/test.service';
import { normalizeTest } from '../../utils/assessmentAdapters';
import { getJourneyRequirements } from '../../utils/proctoringRequirements';
import { readTestAccessError } from '../../utils/testAccessError';
import {
  ENTIRE_SCREEN_REQUIRED,
  requestEntireScreenShare,
} from '../../utils/screenCapture';
import {
  clearScreenStream,
  peekScreenStream,
  storeScreenStream,
} from '../../utils/screenShareState';
import useLanguage from '../../hooks/useLanguage';
import AppShell from '../../design/shell/AppShell';
import PageHead from '../../design/shell/PageHead';
import Card from '../../design/components/Card';
import Button from '../../design/components/Button';
import { landCards, fileIn } from '../../design/motion';
import './SystemCheckPageSb.css';

export default function SystemCheckPageSb() {
  const { testId } = useParams();
  const navigate = useNavigate();
  const { t } = useLanguage();
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const canvasRef = useRef(null);
  const micStreamRef = useRef(null);
  const micAudioCtxRef = useRef(null);
  const micIntervalRef = useRef(null);
  const micTimeoutRef = useRef(null);

  const [camera, setCamera] = useState('pending');
  const [mic, setMic] = useState('pending');
  const [screen, setScreen] = useState('pending');
  const [fullscreen, setFullscreen] = useState('pending');
  const [micLevel, setMicLevel] = useState(0);
  const [lighting, setLighting] = useState('pending');
  const [lightingScore, setLightingScore] = useState(0);
  const [screenError, setScreenError] = useState('');

  const [proctorCfg, setProctorCfg] = useState({});
  const [requirements, setRequirements] = useState(getJourneyRequirements({}));
  const [configLoading, setConfigLoading] = useState(true);
  const [configError, setConfigError] = useState('');
  const [continueBusy, setContinueBusy] = useState(false);
  const [checksBusy, setChecksBusy] = useState(false);

  const attachCameraStream = useCallback(async () => {
    const video = videoRef.current;
    const stream = streamRef.current;
    if (!video || !stream) return;
    if (video.srcObject !== stream) video.srcObject = stream;
    try { await video.play(); } catch { /* play() rejected during transient mount — autoplay resumes. */ }
  }, []);

  const stopCamera = useCallback(() => {
    if (videoRef.current) { videoRef.current.pause?.(); videoRef.current.srcObject = null; }
    if (streamRef.current) { streamRef.current.getTracks().forEach((t) => t.stop()); streamRef.current = null; }
  }, []);

  const stopMicMonitor = useCallback(() => {
    if (micIntervalRef.current) { clearInterval(micIntervalRef.current); micIntervalRef.current = null; }
    if (micTimeoutRef.current)  { clearTimeout(micTimeoutRef.current);  micTimeoutRef.current  = null; }
    if (micStreamRef.current)   { micStreamRef.current.getTracks().forEach((tr) => tr.stop()); micStreamRef.current = null; }
    if (micAudioCtxRef.current) {
      micAudioCtxRef.current.close().catch(() => { setConfigError(t?.('syscheck_mic_release_error') || 'Could not release microphone.'); });
      micAudioCtxRef.current = null;
    }
    setMicLevel(0);
  }, [t]);

  const checkCamera = useCallback(async (required) => {
    stopCamera();
    if (!required) { setCamera('passed'); return; }
    setCamera('checking');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: true });
      streamRef.current = stream;
      if (videoRef.current) void attachCameraStream();
      setCamera('passed');
    } catch { setCamera('failed'); }
  }, [attachCameraStream, stopCamera]);

  const checkMic = useCallback(async (required) => {
    stopMicMonitor();
    if (!required) { setMic('passed'); return; }
    setMic('checking');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      micStreamRef.current = stream;
      const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      micAudioCtxRef.current = audioCtx;
      const source = audioCtx.createMediaStreamSource(stream);
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);
      const data = new Uint8Array(analyser.frequencyBinCount);
      micIntervalRef.current = setInterval(() => {
        analyser.getByteFrequencyData(data);
        const avg = data.reduce((a, b) => a + b, 0) / data.length;
        setMicLevel(Math.min(100, avg * 2));
      }, 100);
      micTimeoutRef.current = setTimeout(() => stopMicMonitor(), 10000);
      setMic('passed');
    } catch { setMic('failed'); }
  }, [stopMicMonitor]);

  const checkFullscreen = useCallback((required) => {
    if (!required) { setFullscreen('passed'); return; }
    setFullscreen('checking');
    const supported = Boolean(document.documentElement.requestFullscreen);
    if (!supported) { setFullscreen('failed'); return; }
    setFullscreen(document.fullscreenElement ? 'passed' : 'pending');
  }, []);

  const requestFullscreen = useCallback(async () => {
    if (!requirements.fullscreenRequired) return;
    if (!document.documentElement.requestFullscreen) { setFullscreen('failed'); return; }
    setFullscreen('checking');
    try {
      await document.documentElement.requestFullscreen();
      setFullscreen(document.fullscreenElement ? 'passed' : 'failed');
    } catch { setFullscreen('failed'); }
  }, [requirements.fullscreenRequired]);

  const hasActiveScreenShare = useCallback(() => {
    const stream = peekScreenStream();
    return Boolean(stream?.getVideoTracks?.().some((track) => track.readyState === 'live'));
  }, []);

  const checkScreenShare = useCallback((required) => {
    if (!required) { clearScreenStream(); setScreen('passed'); setScreenError(''); return; }
    if (hasActiveScreenShare()) { setScreen('passed'); setScreenError(''); return; }
    setScreen('pending'); setScreenError('');
  }, [hasActiveScreenShare]);

  const requestScreenShare = useCallback(async () => {
    if (!requirements.screenRequired) return;
    setScreen('checking');
    setScreenError('');
    try {
      const stream = await requestEntireScreenShare();
      storeScreenStream(stream);
      setScreen('passed');
    } catch (error) {
      clearScreenStream();
      setScreen('failed');
      if (error?.code === ENTIRE_SCREEN_REQUIRED) {
        setScreenError(t?.('syscheck_entire_screen_error') || 'Please share your entire screen (not a window or a tab).');
        return;
      }
      if (error?.name === 'NotAllowedError') {
        setScreenError(t?.('syscheck_screen_denied') || 'Screen sharing was denied.');
        return;
      }
      setScreenError(error?.message || t?.('syscheck_screen_start_error') || 'Could not start screen share.');
    }
  }, [requirements.screenRequired, t]);

  const loadConfig = useCallback(async () => {
    setConfigLoading(true);
    setConfigError('');
    if (!testId) {
      setConfigError(t?.('syscheck_invalid_link') || 'Invalid link.');
      setProctorCfg({});
      setRequirements(getJourneyRequirements({}));
      setConfigLoading(false);
      return;
    }
    try {
      const { data } = await getTest(testId);
      const normalized = normalizeTest(data);
      const cfg = normalized?.proctoring_config || {};
      setProctorCfg(cfg);
      setRequirements(getJourneyRequirements(cfg));
    } catch (error) {
      setConfigError(readTestAccessError(error, t?.('syscheck_load_config_error') || 'Could not load test requirements.'));
      setProctorCfg({});
      setRequirements(getJourneyRequirements({}));
    } finally {
      setConfigLoading(false);
    }
  }, [testId, t]);

  const rerunChecks = useCallback(async () => {
    if (checksBusy || configLoading || configError) return;
    setChecksBusy(true);
    try {
      await checkCamera(requirements.cameraRequired);
      await checkMic(requirements.micRequired);
      checkScreenShare(requirements.screenRequired);
      checkFullscreen(requirements.screenRequired ? false : requirements.fullscreenRequired);
      if (!requirements.lightingRequired) { setLighting('passed'); setLightingScore(1); }
      else setLighting('pending');
    } finally {
      setChecksBusy(false);
    }
  }, [
    checkCamera, checkScreenShare, checkFullscreen, checkMic, checksBusy,
    configError, configLoading, requirements.cameraRequired,
    requirements.fullscreenRequired, requirements.lightingRequired,
    requirements.micRequired, requirements.screenRequired,
  ]);

  useEffect(() => { void loadConfig(); return () => { stopCamera(); stopMicMonitor(); }; }, [loadConfig, stopCamera, stopMicMonitor]);

  useEffect(() => {
    if (configLoading) return;
    checkCamera(requirements.cameraRequired);
    checkMic(requirements.micRequired);
    checkScreenShare(requirements.screenRequired);
    checkFullscreen(requirements.screenRequired ? false : requirements.fullscreenRequired);
    if (!requirements.lightingRequired) { setLighting('passed'); setLightingScore(1); }
    else setLighting('pending');
  }, [
    configLoading,
    requirements.cameraRequired, requirements.micRequired, requirements.screenRequired,
    requirements.fullscreenRequired, requirements.lightingRequired,
    checkCamera, checkScreenShare, checkMic, checkFullscreen,
  ]);

  useEffect(() => { if (camera !== 'passed') return; void attachCameraStream(); }, [attachCameraStream, camera]);

  useEffect(() => {
    if (!requirements.lightingRequired) return undefined;
    if (camera !== 'passed' || !videoRef.current) { setLighting('pending'); return undefined; }
    const canvas = canvasRef.current || document.createElement('canvas');
    canvasRef.current = canvas;
    let raf = 0;
    const sample = () => {
      const vid = videoRef.current;
      if (vid && vid.videoWidth > 0) {
        canvas.width = vid.videoWidth;
        canvas.height = vid.videoHeight;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(vid, 0, 0, canvas.width, canvas.height);
        const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
        let sum = 0;
        for (let i = 0; i < data.length; i += 4) sum += (data[i] + data[i + 1] + data[i + 2]) / 3;
        const avg = sum / (data.length / 4) / 255;
        setLightingScore(avg);
        const minScore = proctorCfg.lighting_min_score || 0.35;
        setLighting(avg >= minScore ? 'passed' : 'failed');
      }
      raf = requestAnimationFrame(sample);
    };
    raf = requestAnimationFrame(sample);
    return () => cancelAnimationFrame(raf);
  }, [camera, requirements.lightingRequired, proctorCfg.lighting_min_score]);

  useEffect(() => {
    const handler = () => {
      if (!requirements.fullscreenRequired) { setFullscreen('passed'); return; }
      setFullscreen(document.fullscreenElement ? 'passed' : 'pending');
    };
    document.addEventListener('fullscreenchange', handler);
    return () => document.removeEventListener('fullscreenchange', handler);
  }, [requirements.fullscreenRequired]);

  useEffect(() => () => { stopCamera(); stopMicMonitor(); }, [stopCamera, stopMicMonitor]);

  const fullscreenRequiredHere = requirements.fullscreenRequired && !requirements.screenRequired;

  const allPassed = useMemo(() => {
    if (configLoading || configError) return false;
    return (
      (!requirements.cameraRequired || camera === 'passed') &&
      (!requirements.micRequired || mic === 'passed') &&
      (!requirements.screenRequired || screen === 'passed') &&
      (!fullscreenRequiredHere || fullscreen === 'passed') &&
      (!requirements.lightingRequired || lighting === 'passed')
    );
  }, [camera, configError, configLoading, fullscreen, fullscreenRequiredHere,
      lighting, mic, screen, requirements.cameraRequired, requirements.micRequired,
      requirements.screenRequired, requirements.lightingRequired]);

  const handleContinue = () => {
    if (!allPassed || continueBusy) return;
    setContinueBusy(true);
    const flags = {
      mic_ok:    !requirements.micRequired     || mic        === 'passed',
      cam_ok:    !requirements.cameraRequired  || camera     === 'passed',
      screen_ok: !requirements.screenRequired  || screen     === 'passed',
      fs_ok:     !requirements.fullscreenRequired || fullscreen === 'passed',
      lighting_score: lightingScore,
      requirements,
    };
    sessionStorage.setItem('precheck_flags', JSON.stringify(flags));
    const next = requirements.identityRequired ? `/tests/${testId}/verify-identity` : `/tests/${testId}/rules`;
    navigate(next);
  };

  const continueLabel = requirements.identityRequired
    ? (t?.('syscheck_continue_identity') || 'Continue to identity check')
    : (t?.('syscheck_continue_rules')    || 'Continue to rules');

  function StateIcon({ state }) {
    if (state === 'passed')   return <span className="sb-syscheck__icon sb-syscheck__icon--good">✓</span>;
    if (state === 'failed')   return <span className="sb-syscheck__icon sb-syscheck__icon--bad">✕</span>;
    if (state === 'checking') return <span className="sb-syscheck__icon sb-syscheck__icon--checking" />;
    return <span className="sb-syscheck__icon sb-syscheck__icon--pending">●</span>;
  }

  function Row({ label, state, children }) {
    return (
      <motion.div
        className={`sb-syscheck__row ${state === 'passed' ? 'is-passed' : state === 'failed' ? 'is-failed' : ''}`}
        variants={fileIn}
      >
        <div className="sb-syscheck__row-head">
          <StateIcon state={state} />
          <span className="sb-syscheck__row-label">{label}</span>
        </div>
        {children}
      </motion.div>
    );
  }

  return (
    <AppShell bare>
      <motion.div className="sb-syscheck" initial="hidden" animate="visible" variants={landCards}>
        <PageHead
          back
          backTo={`/tests/${testId}`}
          eyebrow={t?.('syscheck_title') || 'System check'}
          title={t?.('syscheck_subtitle') || "Let's make sure your device is ready."}
        />

        {configError ? (
          <div className="sb-syscheck__error" role="alert">
            <span>{configError}</span>
            <Button variant="ghost" size="sm" onClick={() => void loadConfig()} disabled={configLoading}>
              {configLoading ? (t?.('syscheck_retrying_requirements') || 'Retrying…') : (t?.('syscheck_retry_loading') || 'Retry')}
            </Button>
          </div>
        ) : null}

        <Card className="sb-syscheck__card">
          <div className="sb-syscheck__list">
            <Row label={t?.('syscheck_camera_access') || 'Camera access'} state={camera}>
              {requirements.cameraRequired && camera === 'passed' ? (
                <div className="sb-syscheck__preview"><video ref={videoRef} className="sb-syscheck__video" autoPlay muted playsInline /></div>
              ) : null}
              {!requirements.cameraRequired ? <p className="sb-syscheck__hint">{t?.('syscheck_not_required') || 'Not required for this test.'}</p> : null}
              {requirements.cameraRequired && camera === 'failed' ? <p className="sb-syscheck__hint">{t?.('syscheck_allow_camera') || 'Allow camera access in your browser.'}</p> : null}
            </Row>

            <Row label={t?.('syscheck_mic_access') || 'Microphone access'} state={mic}>
              {!requirements.micRequired ? <p className="sb-syscheck__hint">{t?.('syscheck_not_required') || 'Not required for this test.'}</p> : null}
              {requirements.micRequired && mic === 'passed' ? (
                <>
                  <div className="sb-syscheck__level"><div className="sb-syscheck__level-fill" style={{ width: `${micLevel}%` }} /></div>
                  <p className="sb-syscheck__hint">{t?.('syscheck_speak_confirm') || 'Say something to confirm the level moves.'}</p>
                </>
              ) : null}
            </Row>

            <Row label={t?.('syscheck_screen_share') || 'Screen share'} state={screen}>
              {!requirements.screenRequired ? (
                <p className="sb-syscheck__hint">{t?.('syscheck_not_required') || 'Not required for this test.'}</p>
              ) : screen === 'passed' ? (
                <span className="sb-syscheck__chip sb-syscheck__chip--good">{t?.('syscheck_screen_shared') || 'Screen shared'}</span>
              ) : (
                <Button variant="ghost" size="sm" onClick={() => void requestScreenShare()} disabled={screen === 'checking' || checksBusy || continueBusy}>
                  {screen === 'checking' ? (t?.('syscheck_requesting_screen') || 'Requesting…') : (t?.('syscheck_share_screen') || 'Share screen')}
                </Button>
              )}
              {requirements.screenRequired && screen === 'pending' ? <p className="sb-syscheck__hint">{t?.('syscheck_share_screen_hint') || 'Pick "Entire Screen" in the browser picker.'}</p> : null}
              {requirements.screenRequired && screenError ? <p className="sb-syscheck__hint sb-syscheck__hint--bad">{screenError}</p> : null}
            </Row>

            <Row label={t?.('syscheck_fullscreen_entry') || 'Fullscreen entry'} state={fullscreenRequiredHere ? fullscreen : 'passed'}>
              {!fullscreenRequiredHere ? (
                <span className="sb-syscheck__chip">
                  {requirements.screenRequired ? (t?.('syscheck_handled_exam_page') || 'Handled on exam page') : (t?.('syscheck_not_required_short') || 'Not required')}
                </span>
              ) : fullscreen === 'passed' ? (
                <span className="sb-syscheck__chip sb-syscheck__chip--good">{t?.('syscheck_fullscreen_active') || 'Fullscreen active'}</span>
              ) : (
                <Button variant="ghost" size="sm" onClick={requestFullscreen} disabled={fullscreen === 'checking'}>
                  {fullscreen === 'checking' ? (t?.('syscheck_checking_fullscreen') || 'Entering…') : (t?.('syscheck_enter_fullscreen') || 'Enter fullscreen')}
                </Button>
              )}
              {fullscreenRequiredHere && fullscreen === 'pending' ? <p className="sb-syscheck__hint">{t?.('syscheck_enter_fullscreen_hint') || 'Click to enter fullscreen.'}</p> : null}
              {fullscreenRequiredHere && fullscreen === 'failed' ? <p className="sb-syscheck__hint sb-syscheck__hint--bad">{t?.('syscheck_fullscreen_required') || 'Fullscreen is required.'}</p> : null}
            </Row>

            <Row label={t?.('syscheck_lighting_quality') || 'Lighting quality'} state={lighting}>
              {!requirements.lightingRequired ? (
                <p className="sb-syscheck__hint">{t?.('syscheck_not_required') || 'Not required for this test.'}</p>
              ) : (
                <p className="sb-syscheck__hint">{t?.('syscheck_brightness') || 'Brightness'}: {(lightingScore * 100).toFixed(0)}%</p>
              )}
            </Row>
          </div>

          {!configError && !configLoading ? (
            <div className="sb-syscheck__actions">
              <Button variant="ghost" onClick={() => navigate(`/tests/${testId}`)} disabled={checksBusy || continueBusy}>
                {t?.('syscheck_back_to_instructions') || 'Back to instructions'}
              </Button>
              <Button variant="ghost" onClick={() => void rerunChecks()} disabled={checksBusy || continueBusy}>
                {checksBusy ? (t?.('syscheck_rerunning') || 'Re-running…') : (t?.('syscheck_rerun_checks') || 'Re-run checks')}
              </Button>
              <Button onClick={handleContinue} disabled={!allPassed || continueBusy}>
                {configLoading
                  ? (t?.('syscheck_loading_requirements') || 'Loading…')
                  : allPassed
                    ? continueLabel
                    : (t?.('syscheck_waiting_checks') || 'Waiting on checks…')}
              </Button>
            </div>
          ) : null}
        </Card>
      </motion.div>
    </AppShell>
  );
}
