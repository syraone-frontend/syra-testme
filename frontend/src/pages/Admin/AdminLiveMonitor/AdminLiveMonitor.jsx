import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Navigate, useSearchParams } from 'react-router-dom'
import useAuth from '../../../hooks/useAuth'
import useLanguage from '../../../hooks/useLanguage'
import api from '../../../services/api'
import styles from './AdminLiveMonitor.module.scss'

const API_BASE = import.meta.env.VITE_API_BASE_URL || '/api'
const WS_BASE = API_BASE.replace(/^http/, 'ws').replace(/\/api\/?$/, '/api')

function SessionCard({ session, onWatch, t }) {
  return (
    <div className={styles.sessionCard}>
      <div className={styles.sessionInfo}>
        <span className={styles.userName}>{session.user_name || t('admin_monitor_unknown_user')}</span>
        <span className={styles.examTitle}>{session.exam_title || t('admin_monitor_unknown_test')}</span>
        <span className={styles.startedAt}>{t('admin_monitor_started_at', { time: session.started_at ? new Date(session.started_at).toLocaleTimeString() : '—' })}</span>
        {session.viewers > 0 && <span className={styles.viewers}>{t('admin_monitor_viewers_watching', { count: session.viewers })}</span>}
      </div>
      <button className={styles.watchBtn} onClick={() => onWatch(session.attempt_id)}>
        {t('admin_monitor_watch_live')}
      </button>
    </div>
  )
}

function LiveViewer({ attemptId, token, onClose }) {
  const { t } = useLanguage()
  const canvasRef = useRef(null)
  const wsRef = useRef(null)
  const reconnectTimer = useRef(null)
  const reconnectCount = useRef(0)
  const intentionalClose = useRef(false)
  const everOpened = useRef(false)
  const accessProbed = useRef(false)
  const [alerts, setAlerts] = useState([])
  const [summary, setSummary] = useState(null)
  const [sessionInfo, setSessionInfo] = useState(null)
  const [connected, setConnected] = useState(false)
  const [error, setError] = useState('')
  const [forceSubmitting, setForceSubmitting] = useState(false)
  const [forceSubmitted, setForceSubmitted] = useState(false)

  // `run` belongs to one effect run: once that run is cleaned up (attempt or token
  // changed, or unmount), its late closes and probes must not reconnect.
  const connectWs = useCallback((run) => {
    if (!attemptId || !token || run.cancelled) return

    const url = `${WS_BASE}/proctoring/admin/live/${attemptId}/ws?token=${encodeURIComponent(token)}`
    const ws = new WebSocket(url)
    wsRef.current = ws

    ws.onopen = () => {
      everOpened.current = true
      setConnected(true)
      setError('')
      reconnectCount.current = 0
    }

    ws.onmessage = (event) => {
      if (event.data instanceof Blob) {
        event.data.arrayBuffer().then((buf) => {
          const bytes = new Uint8Array(buf)
          if (bytes.length < 2) return
          const jpegData = bytes.slice(1)
          const blob = new Blob([jpegData], { type: 'image/jpeg' })
          const blobUrl = URL.createObjectURL(blob)
          const img = new Image()
          img.onload = () => {
            const canvas = canvasRef.current
            if (!canvas) return
            canvas.width = img.width
            canvas.height = img.height
            const ctx = canvas.getContext('2d')
            ctx.drawImage(img, 0, 0)
            URL.revokeObjectURL(blobUrl)
          }
          img.onerror = () => URL.revokeObjectURL(blobUrl)
          img.src = blobUrl
        })
        return
      }

      try {
        const data = JSON.parse(event.data)
        if (data.type === 'connected') {
          setSessionInfo(data)
        } else if (data.type === 'alert') {
          setAlerts((prev) => [data, ...prev].slice(0, 50))
        } else if (data.type === 'live_summary') {
          setSummary(data)
        } else if (data.type === 'session_ended') {
          setError(t('admin_monitor_session_ended'))
          setConnected(false)
          intentionalClose.current = true
        } else if (data.type === 'force_submitted') {
          setForceSubmitted(true)
          setError(t('admin_monitor_attempt_force_submitted'))
          intentionalClose.current = true
        } else if (data.type === 'error') {
          setError(data.detail || t('admin_monitor_unknown_error'))
        }
      } catch {
        // ignore parse errors
      }
    }

    ws.onclose = (event) => {
      if (run.cancelled) return
      setConnected(false)
      if (intentionalClose.current) return

      const scheduleReconnect = () => {
        // Auto-reconnect with exponential backoff (max 10s), up to 5 attempts
        if (run.cancelled || intentionalClose.current || reconnectCount.current >= 5) return
        const delay = Math.min(1000 * 2 ** reconnectCount.current, 10000)
        reconnectCount.current += 1
        setError(t('admin_monitor_disconnected_reconnecting', { seconds: Math.round(delay / 1000) }))
        reconnectTimer.current = setTimeout(() => connectWs(run), delay)
      }

      // Terminal closes: retrying cannot succeed
      const code = Number(event?.code)
      if (code === 4401 || code === 4403) {
        intentionalClose.current = true
        setError(t('admin_monitor_no_permission'))
        return
      }
      if (code === 4404) {
        // Keep the backend's error message already received
        intentionalClose.current = true
        setError((prev) => prev || t('admin_monitor_unknown_error'))
        return
      }
      if (code === 1000) {
        intentionalClose.current = true
        setError(t('admin_monitor_session_ended'))
        return
      }

      // A denied handshake reaches the browser as 1006 before onopen; probe once to tell it from a network drop
      if (!everOpened.current && !accessProbed.current) {
        accessProbed.current = true
        api.get('/proctoring/admin/live')
          .then(scheduleReconnect)
          .catch((err) => {
            if (run.cancelled || intentionalClose.current) return
            if (Number(err?.response?.status) === 403) {
              intentionalClose.current = true
              setError(t('admin_monitor_no_permission'))
              return
            }
            scheduleReconnect()
          })
        return
      }
      scheduleReconnect()
    }

    ws.onerror = () => {
      if (!run.cancelled && !intentionalClose.current) {
        setError(t('admin_monitor_ws_connection_failed'))
      }
    }
  }, [attemptId, token])

  useEffect(() => {
    intentionalClose.current = false
    everOpened.current = false
    accessProbed.current = false
    reconnectCount.current = 0
    const run = { cancelled: false }
    connectWs(run)

    return () => {
      run.cancelled = true
      intentionalClose.current = true
      clearTimeout(reconnectTimer.current)
      wsRef.current?.close()
      wsRef.current = null
    }
  }, [connectWs])

  const handleForceSubmit = async () => {
    if (!window.confirm(t('admin_monitor_confirm_force_submit'))) return
    setForceSubmitting(true)
    try {
      await api.post(`/proctoring/admin/sessions/${attemptId}/force-submit`)
      setForceSubmitted(true)
      setError(t('admin_monitor_attempt_force_submitted'))
    } catch (err) {
      const detail = err.response?.data?.detail || t('admin_monitor_force_submit_failed')
      setError(detail)
    } finally {
      setForceSubmitting(false)
    }
  }

  return (
    <div className={styles.liveViewer}>
      <div className={styles.viewerHeader}>
        <div className={styles.viewerTitle}>
          <span className={`${styles.statusDot} ${connected ? styles.connected : styles.disconnected}`} />
          {sessionInfo?.user_name || t('admin_monitor_loading')} — {sessionInfo?.exam_title || ''}
        </div>
        <div className={styles.viewerActions}>
          {!forceSubmitted && (
            <button
              className={styles.forceSubmitBtn}
              onClick={handleForceSubmit}
              disabled={forceSubmitting}
            >
              {forceSubmitting ? t('admin_monitor_submitting') : t('admin_monitor_force_submit')}
            </button>
          )}
          <button className={styles.closeBtn} onClick={onClose}>{t('admin_monitor_close')}</button>
        </div>
      </div>

      <div className={styles.viewerBody}>
        <div className={styles.videoPanel}>
          <canvas ref={canvasRef} className={styles.videoCanvas} />
          {!connected && error && <div className={styles.errorOverlay}>{error}</div>}
          {forceSubmitted && <div className={styles.errorOverlay}>{t('settings_attempt_force_submitted')}</div>}
        </div>

        <div className={styles.sidePanel}>
          {summary && (
            <div className={styles.summaryBox}>
              <h4>{t('live_stats')}</h4>
              <div className={styles.statRow}><span>{t('live_alerts')}</span><strong>{summary.alerts_fired || 0}</strong></div>
              <div className={styles.statRow}><span>{t('live_risk_score')}</span><strong>{summary.risk_score || 0}</strong></div>
              <div className={styles.statRow}><span>{t('live_face_present')}</span><strong>{summary.face_present_pct || 0}%</strong></div>
              <div className={styles.statRow}><span>{t('live_attention')}</span><strong>{summary.attention_pct || 0}%</strong></div>
              <div className={styles.statRow}><span>{t('live_violation_score')}</span><strong>{summary.violation_score || 0}</strong></div>
            </div>
          )}

          <div className={styles.alertList}>
            <h4>{t('live_recent_alerts')}</h4>
            {alerts.length === 0 && <p className={styles.noAlerts}>{t('live_no_alerts')}</p>}
            {alerts.map((alert, i) => (
              <div key={i} className={`${styles.alertItem} ${styles[`severity${alert.severity}`]}`}>
                <span className={styles.alertType}>{alert.event_type}</span>
                <span className={styles.alertDetail}>{alert.detail}</span>
                <span className={styles.alertTime}>
                  {alert.timestamp ? new Date(alert.timestamp).toLocaleTimeString() : ''}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}

export default function AdminLiveMonitor() {
  const { tokens } = useAuth()
  const { t } = useLanguage()
  const [searchParams] = useSearchParams()
  const [sessions, setSessions] = useState([])
  const [loading, setLoading] = useState(true)
  const [accessDenied, setAccessDenied] = useState(false)
  const [watchingAttemptId, setWatchingAttemptId] = useState(searchParams.get('attempt') || null)
  const pollRef = useRef(null)

  const fetchSessions = useCallback(async () => {
    try {
      const res = await api.get('/proctoring/admin/live')
      setSessions(res.data?.active_sessions || [])
      setAccessDenied(false)
    } catch (error) {
      if (Number(error?.response?.status) === 403) {
        setAccessDenied(true)
        setSessions([])
      }
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    fetchSessions()
    if (watchingAttemptId) return
    pollRef.current = setInterval(fetchSessions, 5000)
    return () => clearInterval(pollRef.current)
  }, [fetchSessions, watchingAttemptId])

  if (accessDenied) {
    return <Navigate to="/access-denied" replace />
  }

  if (watchingAttemptId) {
    return (
      <div className={styles.container}>
        <LiveViewer
          attemptId={watchingAttemptId}
          token={tokens?.access_token}
          onClose={() => setWatchingAttemptId(null)}
        />
      </div>
    )
  }

  return (
    <div className={styles.container}>
      <div className={styles.header}>
        <h1>{t('admin_monitor_title')}</h1>
        <p className={styles.subtitle}>
          {sessions.length === 0
            ? t('admin_monitor_no_sessions')
            : t('admin_monitor_active_sessions', { count: sessions.length })
          }
        </p>
      </div>

      {loading && <p>{t('admin_monitor_loading')}</p>}

      <div className={styles.sessionGrid}>
        {sessions.map((session) => (
          <SessionCard
            key={session.attempt_id}
            session={session}
            onWatch={setWatchingAttemptId}
            t={t}
          />
        ))}
      </div>
    </div>
  )
}
