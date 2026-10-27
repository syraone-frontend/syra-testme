import React from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter, Route, Routes, useParams } from 'react-router-dom'

import en from '../../locales/en.json'
import ar from '../../locales/ar.json'
import Proctoring from './Proctoring'
import { getAttemptId, getAttemptTestId, setAttemptId, setAttemptTestId } from '../../utils/attemptSession'

const getAttemptMock = vi.fn()
const getAttemptAnswersMock = vi.fn()
const submitAnswerMock = vi.fn()
const submitAttemptMock = vi.fn()
const getTestQuestionsMock = vi.fn()
const getTestMock = vi.fn()
const getLearnerSectionsMock = vi.fn()
const finishAttemptSectionMock = vi.fn()
const consumeScreenStreamMock = vi.fn()
const proctoringPingMock = vi.fn()
const getProctoringVideoJobStatusMock = vi.fn()
const reportProctoringVideoUploadProgressMock = vi.fn()
const uploadProctoringVideoMock = vi.fn()
const overlayState = {
  cameraStream: null,
}
const langState = vi.hoisted(() => ({ lang: 'en' }))

function MotionDiv({ children, initial, animate, exit, transition, whileHover, whileTap, ...props }) {
  return <div {...props}>{children}</div>
}

function MotionButton({ children, initial, animate, exit, transition, whileHover, whileTap, ...props }) {
  return <button {...props}>{children}</button>
}

function MotionLabel({ children, initial, animate, exit, transition, whileHover, whileTap, ...props }) {
  return <label {...props}>{children}</label>
}

vi.mock('framer-motion', () => ({
  motion: {
    div: MotionDiv,
    button: MotionButton,
    label: MotionLabel,
  },
  AnimatePresence: ({ children }) => <>{children}</>,
}))

// Same shape as the shared test override, but the language can be switched per test.
vi.mock('../../hooks/useLanguage', async () => {
  const enStrings = (await import('../../locales/en.json')).default
  const arStrings = (await import('../../locales/ar.json')).default
  const bundles = { en: enStrings, ar: arStrings }
  const contexts = {}
  const build = (lang) => ({
    lang,
    t: (key, vars) => {
      let str = bundles[lang]?.[key] ?? enStrings[key] ?? key
      if (vars && typeof vars === 'object') {
        Object.entries(vars).forEach(([k, v]) => {
          str = str.replace(new RegExp(`\\{\\{${k}\\}\\}`, 'g'), String(v ?? ''))
        })
      }
      return str
    },
    setLanguage: () => {},
    dir: lang === 'ar' ? 'rtl' : 'ltr',
    fontFamily: null,
    languages: [],
  })
  return {
    LanguageProvider: ({ children }) => children,
    default: () => {
      if (!contexts[langState.lang]) contexts[langState.lang] = build(langState.lang)
      return contexts[langState.lang]
    },
  }
})

vi.mock('../../hooks/useAuth', () => ({
  default: () => ({
    tokens: { access_token: 'test-token' },
  }),
}))

vi.mock('../../components/ProctorOverlay/ProctorOverlay', () => ({
  default: ({ onStreamReady }) => {
    React.useEffect(() => {
      if (overlayState.cameraStream) onStreamReady?.(overlayState.cameraStream)
    }, [onStreamReady])
    return <div>Proctor Overlay</div>
  },
}))

vi.mock('../../components/ViolationToast/ViolationToast', () => ({
  default: ({ event }) => <div>{event?.detail}</div>,
}))

vi.mock('../../services/attempt.service', () => ({
  getAttempt: (...args) => getAttemptMock(...args),
  getAttemptAnswers: (...args) => getAttemptAnswersMock(...args),
  submitAnswer: (...args) => submitAnswerMock(...args),
  submitAttempt: (...args) => submitAttemptMock(...args),
}))

vi.mock('../../services/test.service', () => ({
  getTest: (...args) => getTestMock(...args),
  getTestQuestions: (...args) => getTestQuestionsMock(...args),
  getLearnerSections: (...args) => getLearnerSectionsMock(...args),
  finishAttemptSection: (...args) => finishAttemptSectionMock(...args),
}))

vi.mock('../../services/proctoring.service', () => ({
  getProctoringVideoJobStatus: (...args) => getProctoringVideoJobStatusMock(...args),
  reportProctoringVideoUploadProgress: (...args) => reportProctoringVideoUploadProgressMock(...args),
  uploadProctoringVideo: (...args) => uploadProctoringVideoMock(...args),
  proctoringPing: (...args) => proctoringPingMock(...args),
}))

vi.mock('../../utils/screenShareState', () => ({
  consumeScreenStream: () => consumeScreenStreamMock(),
}))

class FakeMediaStream {
  constructor(tracks = []) {
    this.tracks = tracks
  }

  getAudioTracks() {
    return []
  }

  getVideoTracks() {
    return this.tracks
  }

  getTracks() {
    return this.tracks
  }
}

class FakeMediaRecorder {
  static isTypeSupported() {
    return true
  }

  constructor() {
    this.state = 'inactive'
    this.listeners = { stop: [] }
  }

  start() {
    this.state = 'recording'
  }

  requestData() {
    this.ondataavailable?.({ data: new Blob(['recording']) })
  }

  addEventListener(type, callback) {
    this.listeners[type] = this.listeners[type] || []
    this.listeners[type].push(callback)
  }

  stop() {
    this.state = 'inactive'
    this.ondataavailable?.({ data: new Blob(['recording']) })
    for (const listener of this.listeners.stop || []) {
      listener()
    }
  }
}

function TestPage() {
  const { testId } = useParams()
  return <div>Test page {testId}</div>
}

function renderPage({ state } = {}) {
  const entry = state ? { pathname: '/attempts/attempt-1/take', state } : '/attempts/attempt-1/take'
  return render(
    <MemoryRouter initialEntries={[entry]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <Routes>
        <Route path="/attempts/:attemptId/take" element={<Proctoring />} />
        <Route path="/attempts/:attemptId" element={<div>Attempt Result</div>} />
        <Route path="/tests" element={<div>Tests list</div>} />
        <Route path="/tests/:testId" element={<TestPage />} />
        <Route path="/tests/:testId/verify-identity" element={<div>Verify identity page</div>} />
      </Routes>
    </MemoryRouter>,
  )
}

async function flush() {
  await act(async () => {
    for (let i = 0; i < 25; i += 1) {
      await Promise.resolve()
    }
  })
}

async function advance(ms) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
}

function httpError(status, detail = 'Request failed') {
  return Object.assign(new Error(detail), { response: { status, data: { detail } } })
}

// What api.js rejects with when no response arrived: an English message and no response.
const NETWORK_MESSAGE = 'Unable to reach the server. Check your connection and try again.'
function networkError() {
  return Object.assign(new Error(NETWORK_MESSAGE), { isNetworkError: true, isTimeout: false })
}

// face_detection makes this a recorded-video journey: camera and screen are both required.
function setupRecordedExam(extraTest = {}) {
  const liveTrack = { kind: 'video', readyState: 'live', stop: vi.fn() }
  overlayState.cameraStream = {
    getVideoTracks: () => [liveTrack],
    getTracks: () => [liveTrack],
  }
  consumeScreenStreamMock.mockReturnValue({
    getVideoTracks: () => [liveTrack],
    getTracks: () => [liveTrack],
  })
  getTestMock.mockResolvedValue({
    data: {
      id: 'exam-1',
      title: 'Physics Final',
      proctoring_config: { face_detection: true },
      ...extraTest,
    },
  })
}

function uploadsFor(source) {
  return uploadProctoringVideoMock.mock.calls.filter((call) => call[2] === source)
}

async function submitThroughUi(strings = en) {
  await flush()
  expect(screen.getByText('Physics Final')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: strings.proctor_review_submit_aria }))
  await flush()
  fireEvent.click(screen.getByRole('button', { name: strings.proctor_confirm_submit }))
  await flush()
}

function reportedStatuses() {
  return reportProctoringVideoUploadProgressMock.mock.calls.map(([, payload]) => payload.status)
}

describe('Proctoring submit and recording uploads', () => {
  const originalMediaRecorder = window.MediaRecorder
  const OriginalMediaStream = window.MediaStream

  beforeEach(() => {
    vi.resetAllMocks()
    vi.useFakeTimers()
    // Failed uploads are logged on purpose; keep the test output readable.
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    // jsdom has no WebGL; the VM check in the page probes it.
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
    window.sessionStorage.clear()
    langState.lang = 'en'
    window.MediaStream = FakeMediaStream
    window.MediaRecorder = FakeMediaRecorder
    consumeScreenStreamMock.mockReturnValue(null)
    overlayState.cameraStream = null
    getProctoringVideoJobStatusMock.mockResolvedValue({ data: { status: 'PROCESSING' } })
    reportProctoringVideoUploadProgressMock.mockResolvedValue({})
    uploadProctoringVideoMock.mockResolvedValue({ status: 200, data: {} })
    proctoringPingMock.mockResolvedValue({ data: { alerts: [], forced_submit: false, submit_reason: null } })
    getAttemptMock.mockResolvedValue({
      data: {
        id: 'attempt-1',
        exam_id: 'exam-1',
        status: 'IN_PROGRESS',
        started_at: new Date().toISOString(),
      },
    })
    getTestMock.mockResolvedValue({
      data: {
        id: 'exam-1',
        title: 'Physics Final',
        proctoring_config: {},
      },
    })
    getTestQuestionsMock.mockResolvedValue({
      data: [{ id: 'question-1', text: 'What is 2 + 2?', question_type: 'TEXT' }],
    })
    getLearnerSectionsMock.mockResolvedValue({ data: [] })
    finishAttemptSectionMock.mockResolvedValue({ data: {} })
    getAttemptAnswersMock.mockResolvedValue({ data: [] })
    submitAttemptMock.mockResolvedValue({ data: { status: 'SUBMITTED' } })
  })

  afterEach(() => {
    cleanup()
    vi.useRealTimers()
    vi.restoreAllMocks()
    window.MediaRecorder = originalMediaRecorder
    window.MediaStream = OriginalMediaStream
  })

  describe('submit errors (N1c)', () => {
    it('keeps the exam open and shows the paused message when submit returns 409 for a paused attempt', async () => {
      submitAttemptMock.mockRejectedValueOnce(httpError(409, 'Attempt is paused'))
      getAttemptMock
        .mockResolvedValueOnce({ data: { id: 'attempt-1', exam_id: 'exam-1', status: 'IN_PROGRESS', started_at: new Date().toISOString() } })
        .mockResolvedValueOnce({ data: { id: 'attempt-1', exam_id: 'exam-1', status: 'IN_PROGRESS', paused: true } })

      renderPage()
      await submitThroughUi()

      expect(submitAttemptMock).toHaveBeenCalledTimes(1)
      expect(screen.getByText(en.proctor_paused_title)).toBeTruthy()
      expect(screen.queryByText('Attempt Result')).toBeNull()
      expect(screen.getByText('Physics Final')).toBeTruthy()
    })

    it('treats 400 as success only when the re-fetched attempt is SUBMITTED', async () => {
      submitAttemptMock.mockRejectedValueOnce(httpError(400, 'Attempt already submitted'))
      getAttemptMock
        .mockResolvedValueOnce({ data: { id: 'attempt-1', exam_id: 'exam-1', status: 'IN_PROGRESS', started_at: new Date().toISOString() } })
        .mockResolvedValueOnce({ data: { id: 'attempt-1', exam_id: 'exam-1', status: 'SUBMITTED', paused: false } })

      renderPage()
      await submitThroughUi()

      expect(screen.getByText('Attempt Result')).toBeTruthy()
    })

    it('shows the localized server detail and stays on the exam when 400 leaves the attempt in progress (ar)', async () => {
      langState.lang = 'ar'
      const arabicDetail = 'لا يمكن تسليم المحاولة في حالتها الحالية'
      submitAttemptMock.mockRejectedValueOnce(httpError(400, arabicDetail))
      getAttemptMock
        .mockResolvedValueOnce({ data: { id: 'attempt-1', exam_id: 'exam-1', status: 'IN_PROGRESS', started_at: new Date().toISOString() } })
        .mockResolvedValueOnce({ data: { id: 'attempt-1', exam_id: 'exam-1', status: 'IN_PROGRESS', paused: false, identity_verified: true } })

      renderPage()
      await submitThroughUi(ar)

      expect(screen.getByText(arabicDetail)).toBeTruthy()
      expect(screen.queryByText('Attempt Result')).toBeNull()
      expect(screen.queryByText(ar.proctor_paused_title)).toBeNull()
      expect(submitAttemptMock).toHaveBeenCalledTimes(1)
    })

    it('shows the localized failure, not the English network message, when submit gets no response (ar)', async () => {
      langState.lang = 'ar'
      submitAttemptMock.mockRejectedValueOnce(networkError())

      renderPage()
      await submitThroughUi(ar)

      expect(screen.getByText(ar.proctor_submission_failed)).toBeTruthy()
      expect(screen.queryByText(NETWORK_MESSAGE)).toBeNull()
      expect(screen.queryByText('Attempt Result')).toBeNull()
      expect(submitAttemptMock).toHaveBeenCalledTimes(1)
    })

    it('offers the identity check when submit is refused for an unverified attempt', async () => {
      submitAttemptMock.mockRejectedValueOnce(httpError(400, 'Pre-test verification required'))
      // Identity checks are part of the recorded journey, so camera and screen are set up too.
      setupRecordedExam({ proctoring_config: { identity_required: true } })
      getAttemptMock
        .mockResolvedValueOnce({ data: { id: 'attempt-1', exam_id: 'exam-1', status: 'IN_PROGRESS', started_at: new Date().toISOString() } })
        .mockResolvedValueOnce({ data: { id: 'attempt-1', exam_id: 'exam-1', status: 'IN_PROGRESS', paused: false, identity_verified: false } })

      renderPage()
      await submitThroughUi()

      expect(screen.getByText('Pre-test verification required')).toBeTruthy()
      fireEvent.click(screen.getByRole('button', { name: en.verify_title }))
      await flush()
      expect(screen.getByText('Verify identity page')).toBeTruthy()
    })
  })

  describe('removed attempt (EXAM-404)', () => {
    it('shows the removed view on load 404 and links back to the test from route state', async () => {
      setAttemptId('attempt-1')
      getAttemptMock.mockRejectedValueOnce(httpError(404, 'Attempt not found'))

      renderPage({ state: { testId: 'exam-7' } })
      await flush()

      expect(screen.getByText(en.proctor_attempt_removed)).toBeTruthy()
      expect(screen.queryByRole('button', { name: en.proctor_retry_loading })).toBeNull()
      expect(getAttemptId()).toBeNull()
      fireEvent.click(screen.getByRole('button', { name: en.rules_start_test }))
      await flush()
      expect(screen.getByText('Test page exam-7')).toBeTruthy()
    })

    it('falls back to the test id stored with the attempt', async () => {
      setAttemptId('attempt-1')
      setAttemptTestId('exam-3')
      getAttemptMock.mockRejectedValueOnce(httpError(404, 'Attempt not found'))

      renderPage()
      await flush()

      expect(getAttemptTestId()).toBeNull()
      fireEvent.click(screen.getByRole('button', { name: en.rules_start_test }))
      await flush()
      expect(screen.getByText('Test page exam-3')).toBeTruthy()
    })

    it('sends the learner to the test list when the test id is unknown', async () => {
      getAttemptMock.mockRejectedValueOnce(httpError(404, 'Attempt not found'))

      renderPage()
      await flush()

      expect(screen.getByText(en.proctor_attempt_removed)).toBeTruthy()
      fireEvent.click(screen.getByRole('button', { name: en.instructions_back_to_tests }))
      await flush()
      expect(screen.getByText('Tests list')).toBeTruthy()
    })

    it('shows the removed view when submit returns 404', async () => {
      submitAttemptMock.mockRejectedValueOnce(httpError(404, 'Attempt not found'))

      renderPage()
      await submitThroughUi()

      expect(screen.getByText(en.proctor_attempt_removed)).toBeTruthy()
      fireEvent.click(screen.getByRole('button', { name: en.rules_start_test }))
      await flush()
      expect(screen.getByText('Test page exam-1')).toBeTruthy()
    })
  })

  describe('recording uploads after submit (N1a, N1b)', () => {
    // Camera goes through the background job queue (202 + job_id); screen is stored directly.
    function cameraUploadQueuesJob() {
      uploadProctoringVideoMock.mockImplementation(async (_attemptId, _sessionId, source) => (
        source === 'camera' ? { status: 202, data: { job_id: 'job-1' } } : { status: 200, data: {} }
      ))
    }

    function statusesFor(source) {
      return reportProctoringVideoUploadProgressMock.mock.calls
        .filter(([, payload]) => payload.source === source)
        .map(([, payload]) => payload.status)
    }

    it('posts /submit before any recording upload', async () => {
      const order = []
      setupRecordedExam()
      submitAttemptMock.mockImplementation(async () => {
        order.push('submit')
        return { data: { status: 'SUBMITTED' } }
      })
      uploadProctoringVideoMock.mockImplementation(async (_attemptId, _sessionId, source) => {
        order.push(`upload:${source}`)
        return { status: 200, data: {} }
      })

      renderPage()
      await submitThroughUi()
      await advance(1000)

      expect(order[0]).toBe('submit')
      expect(order.slice(1).sort()).toEqual(['upload:camera', 'upload:screen'])
      expect(screen.getByText('Attempt Result')).toBeTruthy()
    })

    it('shows the submitted overlay with Retry and Continue when uploads fail, and Retry never re-submits', async () => {
      vi.setSystemTime(new Date('2026-03-07T10:00:00Z'))
      setupRecordedExam({ time_limit_minutes: 1 })
      getAttemptMock.mockResolvedValue({
        data: { id: 'attempt-1', exam_id: 'exam-1', status: 'IN_PROGRESS', started_at: '2026-03-07T09:59:30Z' },
      })
      uploadProctoringVideoMock.mockImplementation(async (_attemptId, _sessionId, _source, _filename, _blob, _metadata, options) => {
        options?.onUploadProgress?.({ loaded: 18, total: 18 })
        throw httpError(503, 'Vimeo video storage is not configured')
      })

      renderPage()
      await submitThroughUi()
      await advance(5000)

      expect(submitAttemptMock).toHaveBeenCalledTimes(1)
      // 503 is capped at two tries per source.
      expect(uploadsFor('camera')).toHaveLength(2)
      expect(uploadsFor('screen')).toHaveLength(2)
      expect(screen.getByText(en.proctor_exam_submitted)).toBeTruthy()
      expect(screen.queryByText('99%')).toBeNull()
      expect(screen.getAllByText('Vimeo video storage is not configured').length).toBeGreaterThan(0)
      expect(statusesFor('camera').at(-1)).toBe('error')
      expect(statusesFor('screen').at(-1)).toBe('error')
      expect(screen.getByRole('button', { name: en.proctor_retry_upload })).toBeTruthy()
      expect(screen.getByRole('button', { name: en.proctor_continue_to_results })).toBeTruthy()

      // The time limit passes while the overlay is up: no second submit.
      await advance(40000)
      expect(submitAttemptMock).toHaveBeenCalledTimes(1)
      expect(screen.queryByText('Attempt Result')).toBeNull()

      const firstCameraBlob = uploadsFor('camera')[0][4]
      fireEvent.click(screen.getByRole('button', { name: en.proctor_retry_upload }))
      await advance(5000)

      expect(uploadsFor('camera')).toHaveLength(4)
      expect(uploadsFor('camera')[2][4]).toBe(firstCameraBlob)
      expect(submitAttemptMock).toHaveBeenCalledTimes(1)

      fireEvent.click(screen.getByRole('button', { name: en.proctor_continue_to_results }))
      await flush()
      expect(screen.getByText('Attempt Result')).toBeTruthy()
      expect(submitAttemptMock).toHaveBeenCalledTimes(1)
    })

    it('shows localized upload rows and errors when a recording upload gets no response (ar)', async () => {
      langState.lang = 'ar'
      setupRecordedExam()
      uploadProctoringVideoMock.mockRejectedValue(networkError())

      renderPage()
      await submitThroughUi(ar)
      await advance(30000)

      expect(submitAttemptMock).toHaveBeenCalledTimes(1)
      expect(screen.getByRole('button', { name: ar.proctor_continue_to_results })).toBeTruthy()
      expect(screen.queryByText(NETWORK_MESSAGE)).toBeNull()
      expect(screen.getByText(ar.proctor_recording_save_error.replace('{{source}}', 'camera'))).toBeTruthy()
      expect(screen.getByText(`${ar.proctor_camera} ${ar.proctor_recording}`)).toBeTruthy()
      expect(screen.getByText(`${ar.proctor_screen} ${ar.proctor_recording}`)).toBeTruthy()
    })

    it('keeps the leave-page warning on while submitted recordings are not on the server', async () => {
      const leavePageWarns = () => {
        const event = new Event('beforeunload', { cancelable: true })
        window.dispatchEvent(event)
        return event.defaultPrevented
      }
      setupRecordedExam()
      const pendingUploads = []
      uploadProctoringVideoMock.mockImplementation(() => new Promise((resolve, reject) => {
        pendingUploads.push({ resolve, reject })
      }))

      renderPage()
      await flush()
      expect(leavePageWarns()).toBe(true)

      await submitThroughUi()
      await advance(500)
      expect(submitAttemptMock).toHaveBeenCalledTimes(1)
      expect(pendingUploads).toHaveLength(2)
      // Submitted, but the recordings are still uploading.
      expect(leavePageWarns()).toBe(true)

      await act(async () => {
        pendingUploads.forEach(({ reject }) => reject(httpError(415, 'Unsupported media type')))
      })
      await advance(500)
      // Upload failed: the recordings still exist only in this page.
      expect(screen.getByRole('button', { name: en.proctor_continue_to_results })).toBeTruthy()
      expect(leavePageWarns()).toBe(true)

      fireEvent.click(screen.getByRole('button', { name: en.proctor_continue_to_results }))
      await flush()
      expect(screen.getByText('Attempt Result')).toBeTruthy()
      expect(leavePageWarns()).toBe(false)
    })

    it('does not retry a 4xx upload rejection', async () => {
      setupRecordedExam()
      uploadProctoringVideoMock.mockRejectedValue(httpError(415, 'Unsupported media type'))

      renderPage()
      await submitThroughUi()
      await advance(5000)

      expect(uploadsFor('camera')).toHaveLength(1)
      expect(uploadsFor('screen')).toHaveLength(1)
      expect(screen.getByRole('button', { name: en.proctor_continue_to_results })).toBeTruthy()
    })

    it('still uploads the camera recording when the screen upload fails', async () => {
      setupRecordedExam()
      uploadProctoringVideoMock.mockImplementation(async (_attemptId, _sessionId, source) => {
        if (source === 'screen') throw httpError(503, 'Vimeo video storage is not configured')
        return { status: 200, data: {} }
      })

      renderPage()
      await submitThroughUi()
      await advance(5000)

      expect(uploadsFor('camera')).toHaveLength(1)
      expect(uploadsFor('screen')).toHaveLength(2)
      expect(statusesFor('camera').at(-1)).toBe('complete')
      expect(screen.getByRole('button', { name: en.proctor_continue_to_results })).toBeTruthy()

      fireEvent.click(screen.getByRole('button', { name: en.proctor_retry_upload }))
      await advance(5000)
      expect(uploadsFor('camera')).toHaveLength(1)
      expect(uploadsFor('screen')).toHaveLength(4)
      expect(submitAttemptMock).toHaveBeenCalledTimes(1)
    })

    it('polls the job status and reports complete only after COMPLETED', async () => {
      setupRecordedExam()
      cameraUploadQueuesJob()
      getProctoringVideoJobStatusMock
        .mockResolvedValueOnce({ data: { status: 'PROCESSING' } })
        .mockResolvedValueOnce({ data: { status: 'COMPLETED' } })

      renderPage()
      await submitThroughUi()
      await advance(500)

      expect(uploadsFor('camera')).toHaveLength(1)
      expect(statusesFor('camera')).not.toContain('complete')
      expect(screen.getByText(en.proctor_upload_processing_background)).toBeTruthy()
      // Continue is offered while processing runs, so the overlay must not say "do not close this page".
      expect(screen.getByRole('button', { name: en.proctor_continue_to_results })).toBeTruthy()
      expect(screen.queryByText(en.proctor_upload_processing)).toBeNull()

      await advance(4000)
      expect(getProctoringVideoJobStatusMock).toHaveBeenCalledWith('attempt-1', 'job-1')
      expect(statusesFor('camera')).not.toContain('complete')
      expect(screen.queryByText('Attempt Result')).toBeNull()

      await advance(4000)
      expect(getProctoringVideoJobStatusMock).toHaveBeenCalledTimes(2)
      expect(statusesFor('camera').at(-1)).toBe('complete')
      expect(screen.getByText('Attempt Result')).toBeTruthy()
    })

    it('falls back to the queued notice when job status returns 503', async () => {
      setupRecordedExam()
      cameraUploadQueuesJob()
      getProctoringVideoJobStatusMock.mockRejectedValue(httpError(503, 'Background proctoring is not enabled'))

      renderPage()
      await submitThroughUi()
      await advance(500)
      expect(screen.getByText(en.proctor_upload_processing_background)).toBeTruthy()

      await advance(4000)
      expect(getProctoringVideoJobStatusMock).toHaveBeenCalledTimes(1)
      expect(statusesFor('camera')).not.toContain('complete')
      expect(statusesFor('camera')).not.toContain('error')
      expect(screen.getByText('Attempt Result')).toBeTruthy()
    })

    it('stops polling the job status after unmount', async () => {
      setupRecordedExam()
      cameraUploadQueuesJob()

      const { unmount } = renderPage()
      await submitThroughUi()
      await advance(4500)
      expect(getProctoringVideoJobStatusMock).toHaveBeenCalledTimes(1)

      unmount()
      await advance(30000)
      expect(getProctoringVideoJobStatusMock).toHaveBeenCalledTimes(1)
    })
  })
})
