import React from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter, Route, Routes } from 'react-router-dom'

import en from '../../locales/en.json'
import Proctoring from './Proctoring'

const getAttemptMock = vi.fn()
const getAttemptAnswersMock = vi.fn()
const submitAnswerMock = vi.fn()
const submitAttemptMock = vi.fn()
const getTestQuestionsMock = vi.fn()
const getTestMock = vi.fn()
const getLearnerSectionsMock = vi.fn()
const finishAttemptSectionMock = vi.fn()
const proctoringPingMock = vi.fn()
const overlayState = { props: null }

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

vi.mock('../../hooks/useAuth', () => ({
  default: () => ({
    tokens: { access_token: 'test-token' },
  }),
}))

// Keeps the latest props so a test can play the WebSocket 'paused' signal.
vi.mock('../../components/ProctorOverlay/ProctorOverlay', () => ({
  default: (props) => {
    overlayState.props = props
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
  getProctoringVideoJobStatus: vi.fn(),
  reportProctoringVideoUploadProgress: vi.fn(() => Promise.resolve({})),
  uploadProctoringVideo: vi.fn(() => Promise.resolve({ status: 200, data: {} })),
  proctoringPing: (...args) => proctoringPingMock(...args),
}))

vi.mock('../../utils/screenShareState', () => ({
  consumeScreenStream: () => null,
}))

const NOW = Date.parse('2026-03-07T10:00:00Z')

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/attempts/attempt-1/take']} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <Routes>
        <Route path="/attempts/:attemptId/take" element={<Proctoring />} />
        <Route path="/attempts/:attemptId" element={<div>Attempt Result</div>} />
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

// The auto-submit countdown schedules one timeout per second after each render,
// so it is advanced one second at a time.
async function runAutoSubmitCountdown() {
  for (let tick = 0; tick < 10; tick += 1) {
    await advance(1000)
  }
  await flush()
}

function httpError(status, detail = 'Request failed') {
  return Object.assign(new Error(detail), { response: { status, data: { detail } } })
}

function attempt(overrides = {}) {
  return {
    id: 'attempt-1',
    exam_id: 'exam-1',
    status: 'IN_PROGRESS',
    paused: false,
    started_at: new Date(NOW).toISOString(),
    ...overrides,
  }
}

function exam(overrides = {}) {
  return {
    data: {
      id: 'exam-1',
      title: 'Physics Final',
      time_limit_minutes: 10,
      proctoring_config: {},
      ...overrides,
    },
  }
}

const answerBox = () => screen.getByPlaceholderText(en.proctor_type_answer)
const submitButton = () => screen.getByRole('button', { name: en.proctor_review_submit_aria })

describe('Proctoring countdown and paused state', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    vi.useFakeTimers()
    vi.setSystemTime(new Date(NOW))
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    // jsdom has no WebGL; the VM check in the page probes it.
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
    window.sessionStorage.clear()
    overlayState.props = null
    proctoringPingMock.mockResolvedValue({ data: { alerts: [], forced_submit: false, submit_reason: null } })
    getAttemptMock.mockResolvedValue({ data: attempt() })
    getTestMock.mockResolvedValue(exam())
    getTestQuestionsMock.mockResolvedValue({
      data: [{ id: 'question-1', text: 'What is 2 + 2?', question_type: 'TEXT' }],
    })
    getLearnerSectionsMock.mockResolvedValue({ data: [] })
    finishAttemptSectionMock.mockResolvedValue({ data: {} })
    getAttemptAnswersMock.mockResolvedValue({ data: [] })
    submitAnswerMock.mockResolvedValue({ data: {} })
    submitAttemptMock.mockResolvedValue({ data: { status: 'SUBMITTED' } })
  })

  afterEach(() => {
    cleanup()
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  describe('server-anchored countdown (N1d)', () => {
    it('uses the server clock from the Date header for the starting time', async () => {
      // The server clock is 120 s ahead of this device: 10:00 naive, 08:00 real.
      getAttemptMock.mockResolvedValue({
        data: attempt(),
        headers: { date: new Date(NOW + 120000).toUTCString() },
      })

      renderPage()
      await flush()

      expect(screen.getByText('08:00')).toBeTruthy()
      expect(screen.queryByText('10:00')).toBeNull()
    })

    it('follows the wall clock, so a suspended tab catches up in one tick', async () => {
      renderPage()
      await flush()
      expect(screen.getByText('10:00')).toBeTruthy()

      // The device slept for 299 s; the next 1 s tick must show 300 s less.
      vi.setSystemTime(new Date(NOW + 299000))
      await advance(1000)
      expect(screen.getByText('05:00')).toBeTruthy()
    })

    it('re-syncs when the page becomes visible again', async () => {
      renderPage()
      await flush()

      vi.setSystemTime(new Date(NOW + 60000))
      await act(async () => {
        document.dispatchEvent(new Event('visibilitychange'))
      })
      expect(screen.getByText('09:00')).toBeTruthy()
    })

    it('starts the auto-submit countdown when the page opens after the deadline', async () => {
      getAttemptMock.mockResolvedValue({
        data: attempt({ started_at: new Date(NOW - 10 * 60000 - 10000).toISOString() }),
      })

      renderPage()
      await flush()

      expect(screen.getByText('00:00')).toBeTruthy()
      expect(screen.getByText(`${en.proctor_auto_submitting_in} 00:10`)).toBeTruthy()
      await runAutoSubmitCountdown()
      expect(submitAttemptMock).toHaveBeenCalledTimes(1)
      expect(screen.getByText('Attempt Result')).toBeTruthy()
    })

    it('stops retrying a save refused with 409 once the attempt is submitted', async () => {
      submitAnswerMock.mockRejectedValue(httpError(409, 'Time limit exceeded'))
      getAttemptMock
        .mockResolvedValueOnce({ data: attempt() })
        .mockResolvedValue({ data: attempt({ status: 'SUBMITTED' }) })

      renderPage()
      await flush()
      fireEvent.change(answerBox(), { target: { value: '4' } })
      await advance(2000)
      await flush()

      expect(screen.queryByText(en.proctor_answers_not_saved)).toBeNull()
      expect(screen.getByText('Attempt Result')).toBeTruthy()
      // The answer was not retried as part of the submit.
      expect(submitAnswerMock).toHaveBeenCalledTimes(1)
      expect(submitAttemptMock).toHaveBeenCalledTimes(1)
    })

    it('shows the time-up message when a save is refused after the deadline', async () => {
      submitAnswerMock.mockRejectedValue(httpError(409, 'Time limit exceeded'))
      getAttemptMock.mockResolvedValue({ data: attempt() })

      renderPage()
      await flush()
      fireEvent.change(answerBox(), { target: { value: '4' } })
      // The server deadline passes while the save waits for its debounce.
      vi.setSystemTime(new Date(NOW + 10 * 60000 + 1000))
      await advance(2000)
      await flush()

      expect(screen.getByText(en.proctor_time_up_unsaved)).toBeTruthy()
      expect(screen.queryByText(en.proctor_answers_not_saved)).toBeNull()
      expect(screen.getByText(`${en.proctor_auto_submitting_in} 00:10`)).toBeTruthy()
    })

    it('shows the paused banner when a save is refused because the attempt is paused', async () => {
      submitAnswerMock.mockRejectedValue(httpError(409, 'Attempt is paused'))
      getAttemptMock
        .mockResolvedValueOnce({ data: attempt() })
        .mockResolvedValue({ data: attempt({ paused: true }) })

      renderPage()
      await flush()
      fireEvent.change(answerBox(), { target: { value: '4' } })
      await advance(2000)
      await flush()

      expect(screen.getByText(en.proctor_paused_title)).toBeTruthy()
      expect(answerBox().disabled).toBe(true)
    })
  })

  describe('paused attempt (N1e, N1g)', () => {
    it('shows the banner, disables answers and Submit, and keeps the countdown running', async () => {
      getAttemptMock.mockResolvedValue({ data: attempt({ paused: true }) })

      renderPage()
      await flush()

      expect(screen.getByText(en.proctor_paused_title)).toBeTruthy()
      expect(screen.getByText(en.proctor_paused_timer_running)).toBeTruthy()
      expect(answerBox().disabled).toBe(true)
      expect(submitButton().disabled).toBe(true)
      expect(screen.getByText('10:00')).toBeTruthy()

      await advance(3000)
      expect(screen.getByText('09:57')).toBeTruthy()
      expect(screen.getByText(en.proctor_paused_title)).toBeTruthy()
    })

    it('polls every 5 s and clears the banner once the attempt is resumed', async () => {
      getAttemptMock
        .mockResolvedValueOnce({ data: attempt({ paused: true }) })
        .mockResolvedValueOnce({ data: attempt({ paused: true }) })
        .mockResolvedValue({ data: attempt({ paused: false }) })

      renderPage()
      await flush()
      expect(getAttemptMock).toHaveBeenCalledTimes(1)

      await advance(5000)
      expect(getAttemptMock).toHaveBeenCalledTimes(2)
      expect(screen.getByText(en.proctor_paused_title)).toBeTruthy()

      await advance(5000)
      expect(getAttemptMock).toHaveBeenCalledTimes(3)
      expect(screen.queryByText(en.proctor_paused_title)).toBeNull()
      expect(answerBox().disabled).toBe(false)
      expect(submitButton().disabled).toBe(false)

      // No more polling after the resume.
      await advance(20000)
      expect(getAttemptMock).toHaveBeenCalledTimes(3)
    })

    it('retries an answer refused during the pause once the attempt is resumed', async () => {
      submitAnswerMock.mockRejectedValueOnce(httpError(409, 'Attempt is paused'))
      getAttemptMock
        .mockResolvedValueOnce({ data: attempt() })
        // The 409 re-check, then the first poll: paused; the second poll: resumed.
        .mockResolvedValueOnce({ data: attempt({ paused: true }) })
        .mockResolvedValueOnce({ data: attempt({ paused: true }) })
        .mockResolvedValue({ data: attempt({ paused: false }) })

      renderPage()
      await flush()
      fireEvent.change(answerBox(), { target: { value: '4' } })
      await advance(2000)
      await flush()
      expect(screen.getByText(en.proctor_paused_title)).toBeTruthy()
      expect(submitAnswerMock).toHaveBeenCalledTimes(1)

      await advance(5000)
      expect(submitAnswerMock).toHaveBeenCalledTimes(1)
      await advance(5000)
      await flush()

      expect(screen.queryByText(en.proctor_paused_title)).toBeNull()
      expect(submitAnswerMock).toHaveBeenCalledTimes(2)
      expect(submitAnswerMock).toHaveBeenLastCalledWith('attempt-1', 'question-1', expect.anything())
      expect(submitAttemptMock).not.toHaveBeenCalled()
    })

    it('enters the paused state from the proctoring WebSocket signal', async () => {
      getTestMock.mockResolvedValue(exam({ proctoring_config: { tab_switch_detect: true } }))

      renderPage()
      await flush()
      expect(screen.queryByText(en.proctor_paused_title)).toBeNull()
      expect(typeof overlayState.props?.onPaused).toBe('function')

      act(() => {
        overlayState.props.onPaused('Attempt is paused')
      })
      expect(screen.getByText(en.proctor_paused_title)).toBeTruthy()
      expect(answerBox().disabled).toBe(true)
    })

    it('stops polling and the countdown on unmount', async () => {
      getAttemptMock.mockResolvedValue({ data: attempt({ paused: true }) })

      const { unmount } = renderPage()
      await flush()
      await advance(5000)
      expect(getAttemptMock).toHaveBeenCalledTimes(2)

      unmount()
      await advance(30000)
      expect(getAttemptMock).toHaveBeenCalledTimes(2)
      expect(vi.getTimerCount()).toBe(0)
    })

    it('auto-submits once after a pause when the time ran out during the pause', async () => {
      // 5 s left and paused: the deadline passes while the attempt is paused.
      getAttemptMock
        .mockResolvedValueOnce({ data: attempt({ paused: true, started_at: new Date(NOW - 10 * 60000 + 5000).toISOString() }) })
        .mockResolvedValueOnce({ data: attempt({ paused: true }) })
        .mockResolvedValue({ data: attempt({ paused: false }) })

      renderPage()
      await flush()
      await advance(6000)
      expect(screen.getByText('00:00')).toBeTruthy()
      // Paused: no countdown and no submit (the server would refuse it with 409).
      expect(screen.queryByText(`${en.proctor_auto_submitting_in} 00:10`)).toBeNull()
      expect(submitAttemptMock).not.toHaveBeenCalled()

      // The second poll (at 10 s) reports the resume.
      await advance(4000)
      expect(screen.queryByText(en.proctor_paused_title)).toBeNull()
      expect(screen.getByText(`${en.proctor_auto_submitting_in} 00:10`)).toBeTruthy()

      await runAutoSubmitCountdown()
      expect(submitAttemptMock).toHaveBeenCalledTimes(1)
      expect(screen.getByText('Attempt Result')).toBeTruthy()
    })

    it('re-arms the time-up submit after a submit refused as paused, without a loop', async () => {
      submitAttemptMock.mockRejectedValueOnce(httpError(409, 'Attempt is paused'))
      getAttemptMock
        .mockResolvedValueOnce({ data: attempt({ started_at: new Date(NOW - 10 * 60000 + 2000).toISOString() }) })
        // Re-check after the refused submit, then the first poll: still paused.
        .mockResolvedValueOnce({ data: attempt({ paused: true }) })
        .mockResolvedValueOnce({ data: attempt({ paused: true }) })
        .mockResolvedValue({ data: attempt({ paused: false }) })

      renderPage()
      await flush()
      // Time runs out, the 10 s countdown ends and the submit is refused as paused.
      await advance(2000)
      await runAutoSubmitCountdown()
      expect(submitAttemptMock).toHaveBeenCalledTimes(1)
      expect(screen.getByText(en.proctor_paused_title)).toBeTruthy()
      expect(screen.queryByText(`${en.proctor_auto_submitting_in} 00:10`)).toBeNull()

      // First poll: still paused, nothing is resubmitted.
      await advance(5000)
      expect(submitAttemptMock).toHaveBeenCalledTimes(1)

      // Second poll: resumed, so the time-up countdown starts again and submits once.
      await advance(5000)
      expect(screen.getByText(`${en.proctor_auto_submitting_in} 00:10`)).toBeTruthy()
      await runAutoSubmitCountdown()
      expect(submitAttemptMock).toHaveBeenCalledTimes(2)
      expect(screen.getByText('Attempt Result')).toBeTruthy()
    })
  })
})
