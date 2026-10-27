import React from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter, Route, Routes } from 'react-router-dom'

import AttemptResult from './AttemptResult'

const getAttempt = vi.fn()
const getAttemptAnswers = vi.fn()
const getAttemptProctoringSummary = vi.fn()
const generateAttemptReport = vi.fn()
const reviewAttemptAnswer = vi.fn()
const finalizeAttemptReview = vi.fn()
const getTestQuestions = vi.fn()
const getTest = vi.fn()

vi.mock('../../services/attempt.service', () => ({
  getAttempt: (...args) => getAttempt(...args),
  getAttemptAnswers: (...args) => getAttemptAnswers(...args),
  getAttemptProctoringSummary: (...args) => getAttemptProctoringSummary(...args),
  generateAttemptReport: (...args) => generateAttemptReport(...args),
  reviewAttemptAnswer: (...args) => reviewAttemptAnswer(...args),
  finalizeAttemptReview: (...args) => finalizeAttemptReview(...args),
}))

vi.mock('../../services/test.service', () => ({
  getTestQuestions: (...args) => getTestQuestions(...args),
  getTest: (...args) => getTest(...args),
}))

let mockUser = { id: 'u1', role: 'LEARNER' }
vi.mock('../../hooks/useAuth', () => ({
  default: () => ({ user: mockUser }),
}))

vi.mock('../../services/api', () => ({
  default: {
    get: vi.fn(),
  },
}))

function renderResult(initialEntry = '/attempts/attempt-1') {
  return render(
    <MemoryRouter initialEntries={[initialEntry]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <Routes>
        <Route path="/attempts/:id" element={<AttemptResult />} />
        <Route path="/admin/tests/:id/manage" element={<div>Manage test route</div>} />
      </Routes>
    </MemoryRouter>,
  )
}

describe('AttemptResult page', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockUser = { id: 'u1', role: 'LEARNER' }
    window.open = vi.fn(() => ({
      closed: false,
      document: {
        open: vi.fn(),
        write: vi.fn(),
        close: vi.fn(),
      },
      close: vi.fn(),
    }))
    window.URL.createObjectURL = vi.fn(() => 'blob:report')
    window.URL.revokeObjectURL = vi.fn()
    HTMLAnchorElement.prototype.click = vi.fn()
    getAttempt.mockResolvedValue({
      data: {
        id: 'attempt-1',
        exam_id: 'exam-1',
        test_title: 'Biology Quiz',
        status: 'SUBMITTED',
        score: 75,
        started_at: '2026-03-05T10:00:00Z',
        submitted_at: '2026-03-05T10:20:00Z',
      },
    })
    getTest.mockResolvedValue({
      data: {
        id: 'exam-1',
        title: 'Biology Quiz',
        settings: { show_answer_review: true, show_correct_answers: true },
        passing_score: 60,
      },
    })
    getAttemptProctoringSummary.mockResolvedValue({
      data: {
        saved_recordings: 0,
        expected_recordings: 0,
        total_events: 0,
        serious_alerts: 0,
        risk_score: 0,
        recent_events: [],
      },
    })
    reviewAttemptAnswer.mockResolvedValue({ data: { id: 'answer-1', question_id: 'question-1', answer: 'Detailed response', is_correct: null, points_earned: 4 } })
    finalizeAttemptReview.mockResolvedValue({
      data: {
        id: 'attempt-1',
        exam_id: 'exam-1',
        test_title: 'Biology Quiz',
        status: 'GRADED',
        score: 88,
        started_at: '2026-03-05T10:00:00Z',
        submitted_at: '2026-03-05T10:20:00Z',
      },
    })
  })

  afterEach(() => {
    cleanup()
    vi.useRealTimers()
  })

  it('keeps the result summary visible when secondary review data fails', async () => {
    getTestQuestions.mockResolvedValue({ data: [] })
    getAttemptAnswers.mockRejectedValue(new Error('answers down'))

    renderResult()

    await waitFor(() => expect(screen.getByText('Biology Quiz')).toBeTruthy())
    expect(screen.getByText('Some details could not be loaded. Try again to see the full review.')).toBeTruthy()
    expect(screen.getByText('75')).toBeTruthy()
  })

  it('says the attempt is not submitted yet and offers resume while it is in progress', async () => {
    getAttempt.mockResolvedValue({
      data: {
        id: 'attempt-1',
        exam_id: 'exam-1',
        test_title: 'Biology Quiz',
        status: 'IN_PROGRESS',
        score: null,
        started_at: '2026-03-05T10:00:00Z',
        submitted_at: null,
      },
    })
    getTestQuestions.mockResolvedValue({ data: [] })
    getAttemptAnswers.mockResolvedValue({ data: [] })

    render(
      <MemoryRouter initialEntries={['/attempts/attempt-1']} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <Routes>
          <Route path="/attempts/:id" element={<AttemptResult />} />
          <Route path="/attempts/:id/take" element={<div>Take exam route</div>} />
        </Routes>
      </MemoryRouter>,
    )

    await waitFor(() => expect(screen.getByText('Not submitted yet')).toBeTruthy())
    expect(screen.queryByText(/^Submitted/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Resume' }))
    await waitFor(() => expect(screen.getByText('Take exam route')).toBeTruthy())
  })

  it('formats JSON-encoded multi answers into readable review text', async () => {
    getTestQuestions.mockResolvedValue({
      data: [
        {
          id: 'question-1',
          text: 'Select two answers',
          correct_answer: '["A","C"]',
        },
      ],
    })
    getAttemptAnswers.mockResolvedValue({
      data: [
        {
          id: 'answer-1',
          question_id: 'question-1',
          answer: '["A","C"]',
          is_correct: true,
        },
      ],
    })

    renderResult()

    await waitFor(() => expect(screen.getByText('Your answer:')).toBeTruthy())
    expect(screen.getByText(/A, C/)).toBeTruthy()
  })

  it('loads and shows a proctoring violation summary', async () => {
    getTestQuestions.mockResolvedValue({ data: [] })
    getAttemptAnswers.mockResolvedValue({ data: [] })
    getAttemptProctoringSummary.mockResolvedValue({
      data: {
        saved_recordings: 2,
        expected_recordings: 2,
        total_events: 2,
        serious_alerts: 2,
        risk_score: 5,
        recent_events: [
          {
            id: 'event-1',
            event_type: 'PHONE_DETECTED',
            severity: 'HIGH',
            detail: 'Phone detected near desk',
            ai_confidence: 0.91,
            occurred_at: '2026-03-05T10:10:00Z',
          },
          {
            id: 'event-2',
            event_type: 'LOOKING_AWAY',
            severity: 'MEDIUM',
            detail: 'Eyes off screen for too long',
            ai_confidence: 0.63,
            occurred_at: '2026-03-05T10:12:00Z',
          },
        ],
      },
    })

    renderResult()

    await waitFor(() => expect(screen.getAllByText('Proctoring Summary').length).toBeGreaterThan(0))
    expect(screen.getByText('Total Alerts')).toBeTruthy()
    expect(screen.getByText('Serious Alerts')).toBeTruthy()
    expect(screen.getByText('Phone detected near desk')).toBeTruthy()
    expect(screen.getByText('91% confidence')).toBeTruthy()
  })

  it('opens the dedicated exam report and downloads the PDF version', async () => {
    getTestQuestions.mockResolvedValue({ data: [] })
    getAttemptAnswers.mockResolvedValue({ data: [] })
    generateAttemptReport.mockImplementation((attemptId, outputFormat) => {
      expect(attemptId).toBe('attempt-1')
      if (outputFormat === 'pdf') {
        return Promise.resolve({ data: new Blob(['pdf'], { type: 'application/pdf' }) })
      }
      return Promise.resolve({ data: '<html><body>Report</body></html>' })
    })

    renderResult()

    await waitFor(() => expect(screen.getByRole('button', { name: /Open exam report/i })).toBeTruthy())

    fireEvent.click(screen.getByRole('button', { name: /Open exam report/i }))
    await waitFor(() => expect(generateAttemptReport).toHaveBeenCalledWith('attempt-1', 'html'))
    expect(window.open).toHaveBeenCalled()
    expect(window.open.mock.results[0].value.document.write).toHaveBeenCalledWith('<html><body>Report</body></html>')

    fireEvent.click(screen.getByRole('button', { name: /Download PDF report/i }))
    await waitFor(() => expect(generateAttemptReport).toHaveBeenCalledWith('attempt-1', 'pdf'))
    expect(window.URL.createObjectURL).toHaveBeenCalled()
  })

  it('reuses a placeholder tab for the HTML report instead of surfacing a false popup error', async () => {
    const openMock = vi.fn()
    const writeMock = vi.fn()
    const closeMock = vi.fn()
    window.open = vi.fn(() => ({
      closed: false,
      document: {
        open: openMock,
        write: writeMock,
        close: closeMock,
      },
      close: vi.fn(),
    }))
    getTestQuestions.mockResolvedValue({ data: [] })
    getAttemptAnswers.mockResolvedValue({ data: [] })
    generateAttemptReport.mockResolvedValue({ data: '<html><body>Report</body></html>' })

    renderResult()

    await waitFor(() => expect(screen.getByRole('button', { name: /Open exam report/i })).toBeTruthy())

    fireEvent.click(screen.getByRole('button', { name: /Open exam report/i }))

    await waitFor(() => expect(writeMock).toHaveBeenCalledWith('<html><body>Report</body></html>'))
    expect(openMock).toHaveBeenCalled()
    expect(closeMock).toHaveBeenCalled()
    expect(screen.queryByText('Unable to open the report in a new tab.')).toBeNull()
  })

  it('shows an awaiting manual review state when the attempt has no final score yet', async () => {
    getAttempt.mockResolvedValueOnce({
      data: {
        id: 'attempt-1',
        exam_id: 'exam-1',
        test_title: 'Biology Quiz',
        status: 'SUBMITTED',
        score: null,
        started_at: '2026-03-05T10:00:00Z',
        submitted_at: '2026-03-05T10:20:00Z',
      },
    })
    getTestQuestions.mockResolvedValueOnce({
      data: [
        { id: 'question-1', text: 'Explain the process', question_type: 'TEXT' },
        { id: 'question-2', text: 'Pick one', question_type: 'MCQ', correct_answer: 'A' },
      ],
    })
    getAttemptAnswers.mockResolvedValueOnce({
      data: [
        { id: 'answer-1', question_id: 'question-1', answer: 'Detailed response', is_correct: null },
        { id: 'answer-2', question_id: 'question-2', answer: 'A', is_correct: true },
      ],
    })

    renderResult()

    await waitFor(() => expect(screen.getByText('Awaiting manual review')).toBeTruthy())
    expect(screen.getByText('Saved Answers')).toBeTruthy()
    expect(screen.queryByText('Answer Review')).toBeNull()
  })

  it('shows manual-review answers accurately and returns admins to Manage Test when opened from there', async () => {
    getAttempt.mockResolvedValueOnce({
      data: {
        id: 'attempt-1',
        exam_id: 'exam-1',
        test_title: 'Biology Quiz',
        status: 'GRADED',
        score: 88,
        started_at: '2026-03-05T10:00:00Z',
        submitted_at: '2026-03-05T10:20:00Z',
      },
    })
    getTestQuestions.mockResolvedValueOnce({
      data: [
        { id: 'question-1', text: 'Explain the process', question_type: 'TEXT', correct_answer: 'Reference rubric answer' },
      ],
    })
    getAttemptAnswers.mockResolvedValueOnce({
      data: [
        { id: 'answer-1', question_id: 'question-1', answer: 'Detailed response', is_correct: null },
      ],
    })

    renderResult('/attempts/attempt-1?from=manage-test&testId=test-1&tab=candidates')

    await waitFor(() => expect(screen.getByText('Opened from Manage Test')).toBeTruthy())
    expect(screen.getByText('Manual review')).toBeTruthy()
    expect(screen.queryByText('Wrong')).toBeNull()
    expect(screen.getByText(/Reference:/)).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: /Back to test management/i }))
    await waitFor(() => expect(screen.getByText('Manage test route')).toBeTruthy())
  })

  it('allows admins to save manual review points and finalize the review from the shared result page', async () => {
    getAttempt.mockResolvedValueOnce({
      data: {
        id: 'attempt-1',
        exam_id: 'exam-1',
        test_title: 'Biology Quiz',
        status: 'SUBMITTED',
        score: null,
        started_at: '2026-03-05T10:00:00Z',
        submitted_at: '2026-03-05T10:20:00Z',
      },
    })
    getTestQuestions.mockResolvedValueOnce({
      data: [
        { id: 'question-1', text: 'Explain the process', question_type: 'TEXT', points: 5, correct_answer: 'Reference rubric answer' },
      ],
    })
    getAttemptAnswers.mockResolvedValueOnce({
      data: [
        { id: 'answer-1', question_id: 'question-1', answer: 'Detailed response', is_correct: null, points_earned: null },
      ],
    })

    renderResult('/attempts/attempt-1?from=manage-test&testId=test-1&tab=candidates')

    await waitFor(() => expect(screen.getByText('Manual review workflow')).toBeTruthy())
    const input = screen.getByRole('spinbutton')
    fireEvent.change(input, { target: { value: '4' } })
    fireEvent.click(screen.getByRole('button', { name: /Save review/i }))

    await waitFor(() => expect(reviewAttemptAnswer).toHaveBeenCalledWith('attempt-1', 'answer-1', 4))
    expect(screen.getByText(/Review points saved/)).toBeTruthy()
    expect(screen.getByText(/Awarded points:/)).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: /Finalize review/i }))
    await waitFor(() => expect(finalizeAttemptReview).toHaveBeenCalledWith('attempt-1'))
    expect(screen.getByText(/Attempt review finalized and score published/)).toBeTruthy()
  })

  describe('verdict gating', () => {
    beforeEach(() => {
      getTestQuestions.mockResolvedValue({ data: [] })
      getAttemptAnswers.mockResolvedValue({ data: [] })
    })

    it('shows a skeleton and no verdict while the test settings are still loading', async () => {
      getTest.mockReturnValue(new Promise(() => {}))
      renderResult()

      await waitFor(() => expect(screen.getByText('Biology Quiz')).toBeTruthy())
      expect(screen.getByTestId('result-score-skeleton')).toBeTruthy()
      expect(screen.queryByText(/Passed/)).toBeNull()
      expect(screen.queryByTestId('result-score-ring')).toBeNull()
    })

    it('shows no verdict and a warning when the test settings fail to load', async () => {
      getTest.mockRejectedValue(new Error('test down'))
      renderResult()

      await waitFor(() => expect(screen.getByText('Some details could not be loaded. Try again to see the full review.')).toBeTruthy())
      expect(screen.queryByText(/Passed/)).toBeNull()
      expect(screen.queryByTestId('result-score-ring')).toBeNull()
      expect(screen.queryByTestId('result-score-skeleton')).toBeNull()
    })

    it('does not call a 0 score Passed when the test has no pass mark', async () => {
      getAttempt.mockResolvedValue({
        data: { id: 'attempt-1', exam_id: 'exam-1', test_title: 'Biology Quiz', status: 'GRADED', score: 0, started_at: '2026-03-05T10:00:00Z', submitted_at: '2026-03-05T10:20:00Z' },
      })
      getTest.mockResolvedValue({ data: { id: 'exam-1', title: 'Biology Quiz', settings: {}, passing_score: null } })
      renderResult()

      await waitFor(() => expect(screen.getByTestId('result-score-ring')).toBeTruthy())
      expect(screen.queryByText(/Passed/)).toBeNull()
      expect(screen.queryByText(/Failed/)).toBeNull()
      expect(screen.getByText('No pass mark set')).toBeTruthy()
    })

    it('shows a readable status label instead of the raw enum', async () => {
      getAttempt.mockResolvedValue({
        data: { id: 'attempt-1', exam_id: 'exam-1', test_title: 'Biology Quiz', status: 'GRADED', score: 80, started_at: '2026-03-05T10:00:00Z', submitted_at: '2026-03-05T10:20:00Z' },
      })
      getTest.mockResolvedValue({ data: { id: 'exam-1', title: 'Biology Quiz', settings: {}, passing_score: 60 } })
      renderResult()

      await waitFor(() => expect(screen.getByTestId('result-score-ring')).toBeTruthy())
      expect(screen.getByText('Graded')).toBeTruthy()
      expect(screen.queryByText('GRADED')).toBeNull()
    })

    it('hides the score for a learner when show_score_report is off', async () => {
      getTest.mockResolvedValue({ data: { id: 'exam-1', title: 'Biology Quiz', settings: { show_score_report: false }, passing_score: 60 } })
      renderResult()

      await waitFor(() => expect(getTest).toHaveBeenCalled())
      await waitFor(() => expect(screen.queryByTestId('result-score-skeleton')).toBeNull())
      expect(screen.queryByTestId('result-score-ring')).toBeNull()
    })

    it('still shows the score on show_score_report off tests to staff', async () => {
      getTest.mockResolvedValue({ data: { id: 'exam-1', title: 'Biology Quiz', settings: { show_score_report: false }, passing_score: 60 } })
      mockUser = { id: 'a1', role: 'ADMIN' }
      renderResult()
      await waitFor(() => expect(screen.getByTestId('result-score-ring')).toBeTruthy())
      cleanup()

      mockUser = { id: 'i1', role: 'INSTRUCTOR' }
      renderResult()
      await waitFor(() => expect(screen.getByTestId('result-score-ring')).toBeTruthy())
      cleanup()

      mockUser = { id: 'u1', role: 'LEARNER' }
      renderResult('/attempts/attempt-1?from=manage-test&testId=test-1&tab=candidates')
      await waitFor(() => expect(screen.getByTestId('result-score-ring')).toBeTruthy())
    })

    it('shows an in-progress card and no score for an unsubmitted attempt', async () => {
      getAttempt.mockResolvedValue({
        data: { id: 'attempt-1', exam_id: 'exam-1', test_title: 'Biology Quiz', status: 'IN_PROGRESS', score: null, started_at: '2026-03-05T10:00:00Z', submitted_at: null },
      })
      render(
        <MemoryRouter initialEntries={['/attempts/attempt-1']} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
          <Routes>
            <Route path="/attempts/:id" element={<AttemptResult />} />
            <Route path="/attempts/:id/take" element={<div>Take exam route</div>} />
          </Routes>
        </MemoryRouter>,
      )

      await waitFor(() => expect(screen.getByText('Attempt still in progress')).toBeTruthy())
      expect(screen.queryByTestId('result-score-ring')).toBeNull()
      expect(screen.queryByText(/Passed/)).toBeNull()
      fireEvent.click(screen.getByRole('button', { name: 'Resume' }))
      await waitFor(() => expect(screen.getByText('Take exam route')).toBeTruthy())
    })

    it('does not offer Resume to staff viewing an in-progress attempt', async () => {
      mockUser = { id: 'a1', role: 'ADMIN' }
      getAttempt.mockResolvedValue({
        data: { id: 'attempt-1', exam_id: 'exam-1', test_title: 'Biology Quiz', status: 'IN_PROGRESS', score: null, started_at: '2026-03-05T10:00:00Z', submitted_at: null },
      })
      renderResult()

      await waitFor(() => expect(screen.getByText('Attempt still in progress')).toBeTruthy())
      expect(screen.queryByRole('button', { name: 'Resume' })).toBeNull()
    })
  })

  describe('recording upload refresh', () => {
    const NOW = new Date('2026-03-05T12:00:00Z')
    const HINT = 'Recordings are still being processed…'
    const summary = (saved) => ({
      data: { saved_recordings: saved, expected_recordings: 2, total_events: 0, serious_alerts: 0, risk_score: 0, recent_events: [] },
    })
    const submittedAttempt = (submittedAt) => ({
      data: { id: 'attempt-1', exam_id: 'exam-1', test_title: 'Biology Quiz', status: 'SUBMITTED', score: 75, started_at: '2026-03-05T11:00:00Z', submitted_at: submittedAt },
    })
    const flush = () => act(async () => { await vi.advanceTimersByTimeAsync(0) })
    const advance = (ms) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })

    beforeEach(() => {
      vi.useFakeTimers()
      vi.setSystemTime(NOW)
      getTestQuestions.mockResolvedValue({ data: [] })
      getAttemptAnswers.mockResolvedValue({ data: [] })
    })

    it('shows 0/2 with a hint, then 2/2 after a poll, and stops polling', async () => {
      getAttempt.mockResolvedValue(submittedAttempt(NOW.toISOString()))
      getAttemptProctoringSummary.mockResolvedValueOnce(summary(0)).mockResolvedValue(summary(2))
      renderResult()
      await flush()

      expect(screen.getByText('0/2')).toBeTruthy()
      expect(screen.queryByText('No proctoring data recorded for this attempt.')).toBeNull()
      expect(screen.getByText(HINT)).toBeTruthy()
      expect(getAttemptProctoringSummary).toHaveBeenCalledTimes(1)

      await advance(10000)
      expect(screen.getByText('2/2')).toBeTruthy()
      expect(screen.queryByText(HINT)).toBeNull()
      expect(getAttemptProctoringSummary).toHaveBeenCalledTimes(2)
      expect(getAttempt).toHaveBeenCalledTimes(1)

      await advance(60000)
      expect(getAttemptProctoringSummary).toHaveBeenCalledTimes(2)
    })

    it('does not poll when the attempt was submitted more than 10 minutes ago', async () => {
      getAttempt.mockResolvedValue(submittedAttempt(new Date(NOW.getTime() - 11 * 60 * 1000).toISOString()))
      getAttemptProctoringSummary.mockResolvedValue(summary(0))
      renderResult()
      await flush()

      expect(screen.getByText('0/2')).toBeTruthy()
      expect(screen.queryByText(HINT)).toBeNull()
      await advance(60000)
      expect(getAttemptProctoringSummary).toHaveBeenCalledTimes(1)
    })

    it('stops polling and drops the hint when the 10 minute window ends', async () => {
      getAttempt.mockResolvedValue(submittedAttempt(new Date(NOW.getTime() - 9 * 60 * 1000 - 30000).toISOString()))
      getAttemptProctoringSummary.mockResolvedValue(summary(0))
      renderResult()
      await flush()
      expect(screen.getByText(HINT)).toBeTruthy()

      await advance(40000)
      expect(screen.queryByText(HINT)).toBeNull()
      const callsAtEnd = getAttemptProctoringSummary.mock.calls.length
      await advance(60000)
      expect(getAttemptProctoringSummary).toHaveBeenCalledTimes(callsAtEnd)
    })

    it('makes no further calls after unmount', async () => {
      getAttempt.mockResolvedValue(submittedAttempt(NOW.toISOString()))
      getAttemptProctoringSummary.mockResolvedValue(summary(0))
      const { unmount } = renderResult()
      await flush()
      expect(getAttemptProctoringSummary).toHaveBeenCalledTimes(1)

      unmount()
      await advance(120000)
      expect(getAttemptProctoringSummary).toHaveBeenCalledTimes(1)
    })
  })
})
