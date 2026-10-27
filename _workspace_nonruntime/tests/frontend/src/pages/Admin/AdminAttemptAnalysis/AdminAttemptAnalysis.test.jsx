import React from 'react'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter, Route, Routes } from 'react-router-dom'

import AdminAttemptAnalysis from './AdminAttemptAnalysis'

const attemptsMock = vi.fn()
const getAttemptMock = vi.fn()
const getAttemptEventsMock = vi.fn()
const getAttemptAnswersMock = vi.fn()
const getAttemptSummaryMock = vi.fn()
const reviewAttemptCertificateMock = vi.fn()
const fetchAuthenticatedMediaObjectUrlMock = vi.fn()

vi.mock('../../../services/admin.service', () => ({
  adminApi: {
    attempts: (...args) => attemptsMock(...args),
    getAttempt: (...args) => getAttemptMock(...args),
    getAttemptEvents: (...args) => getAttemptEventsMock(...args),
    getAttemptAnswers: (...args) => getAttemptAnswersMock(...args),
    getAttemptSummary: (...args) => getAttemptSummaryMock(...args),
    reviewAttemptCertificate: (...args) => reviewAttemptCertificateMock(...args),
  },
}))

vi.mock('../../../utils/authenticatedMedia', () => ({
  fetchAuthenticatedMediaObjectUrl: (...args) => fetchAuthenticatedMediaObjectUrlMock(...args),
  revokeObjectUrl: vi.fn(),
}))

function emptySummary(overrides = {}) {
  return {
    total_events: 0,
    severity_counts: { HIGH: 0, MEDIUM: 0, LOW: 0 },
    saved_recordings: 0,
    expected_recordings: 0,
    ...overrides,
  }
}

describe('AdminAttemptAnalysis', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    attemptsMock.mockResolvedValue({ data: [] })
    getAttemptMock.mockResolvedValue({ data: null })
    getAttemptEventsMock.mockResolvedValue({ data: [] })
    getAttemptAnswersMock.mockResolvedValue({ data: [] })
    getAttemptSummaryMock.mockResolvedValue({ data: emptySummary() })
    fetchAuthenticatedMediaObjectUrlMock.mockResolvedValue('blob:evidence')
  })

  afterEach(() => {
    cleanup()
  })

  it('renders a stable empty state when no attempts exist', async () => {
    render(
      <MemoryRouter
        initialEntries={['/admin/attempt-analysis']}
        future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
      >
        <Routes>
          <Route path="/admin/attempt-analysis" element={<AdminAttemptAnalysis />} />
        </Routes>
      </MemoryRouter>,
    )

    await waitFor(() => expect(screen.getByText('No attempts are available yet.')).toBeTruthy())
    expect(getAttemptMock).not.toHaveBeenCalled()
    expect(getAttemptEventsMock).not.toHaveBeenCalled()
    expect(getAttemptAnswersMock).not.toHaveBeenCalled()
  })

  it('auto-selects the newest available attempt and loads its details', async () => {
    attemptsMock.mockResolvedValue({
      data: [
        {
          id: 'attempt-1',
          test_title: 'Physics Midterm',
          user_name: 'Grace Hopper',
          status: 'SUBMITTED',
          started_at: '2026-03-06T10:00:00Z',
          submitted_at: '2026-03-06T10:20:00Z',
          score: 91,
        },
      ],
    })
    getAttemptMock.mockResolvedValue({
      data: {
        id: 'attempt-1',
        test_title: 'Physics Midterm',
        user_name: 'Grace Hopper',
        status: 'SUBMITTED',
        started_at: '2026-03-06T10:00:00Z',
        submitted_at: '2026-03-06T10:20:00Z',
        score: 91,
      },
    })

    render(
      <MemoryRouter
        initialEntries={['/admin/attempt-analysis']}
        future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
      >
        <Routes>
          <Route path="/admin/attempt-analysis" element={<AdminAttemptAnalysis />} />
        </Routes>
      </MemoryRouter>,
    )

    await waitFor(() => expect(getAttemptMock).toHaveBeenCalledWith('attempt-1', expect.objectContaining({
      signal: expect.any(AbortSignal),
    })))
    await waitFor(() => expect(screen.getByText('Grace Hopper')).toBeTruthy())
    expect(screen.getAllByText('Integrity').length).toBeGreaterThan(0)
  })

  it('keeps the attempt visible when secondary analysis feeds fail', async () => {
    attemptsMock.mockResolvedValue({
      data: [
        {
          id: 'attempt-2',
          test_title: 'Chemistry Quiz',
          user_name: 'Ada Lovelace',
          status: 'SUBMITTED',
          started_at: '2026-03-06T12:00:00Z',
        },
      ],
    })
    getAttemptMock.mockResolvedValue({
      data: {
        id: 'attempt-2',
        test_title: 'Chemistry Quiz',
        user_name: 'Ada Lovelace',
        status: 'SUBMITTED',
        started_at: '2026-03-06T12:00:00Z',
      },
    })
    getAttemptEventsMock.mockRejectedValue(new Error('events unavailable'))

    render(
      <MemoryRouter
        initialEntries={['/admin/attempt-analysis']}
        future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
      >
        <Routes>
          <Route path="/admin/attempt-analysis" element={<AdminAttemptAnalysis />} />
        </Routes>
      </MemoryRouter>,
    )

    await waitFor(() => expect(screen.getByText('Ada Lovelace')).toBeTruthy())
    expect(screen.getByText(/Some analysis data could not be loaded\. Retry to refresh\./)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Timeline' }))
    await waitFor(() => expect(screen.getByText('No events recorded.')).toBeTruthy())
  })

  it('opens evidence in a lightbox with severity details', async () => {
    attemptsMock.mockResolvedValue({
      data: [
        {
          id: 'attempt-3',
          test_title: 'Security Audit',
          user_name: 'Grace Hopper',
          status: 'SUBMITTED',
          started_at: '2026-03-06T08:00:00Z',
        },
      ],
    })
    getAttemptMock.mockResolvedValue({
      data: {
        id: 'attempt-3',
        test_title: 'Security Audit',
        user_name: 'Grace Hopper',
        status: 'SUBMITTED',
        started_at: '2026-03-06T08:00:00Z',
      },
    })
    getAttemptEventsMock.mockResolvedValue({
      data: [
        {
          id: 'event-1',
          event_type: 'PHONE_DETECTED',
          severity: 'HIGH',
          detail: 'Phone detected near frame',
          ai_confidence: 0.95,
          occurred_at: '2026-03-06T08:05:00Z',
          meta: { evidence: '/api/media/evidence/event-1.png' },
        },
      ],
    })

    render(
      <MemoryRouter
        initialEntries={['/admin/attempt-analysis']}
        future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
      >
        <Routes>
          <Route path="/admin/attempt-analysis" element={<AdminAttemptAnalysis />} />
        </Routes>
      </MemoryRouter>,
    )

    await waitFor(() => expect(screen.getByText('Grace Hopper')).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: 'Evidence' }))
    await waitFor(() => expect(screen.getByText('95% confidence')).toBeTruthy())

    fireEvent.click(screen.getByRole('button', { name: /Evidence 1/i }))

    const dialog = await screen.findByRole('dialog', { name: 'Evidence preview' })
    expect(within(dialog).getByText('Phone detected near frame')).toBeTruthy()
    expect(within(dialog).getByText('95% confidence')).toBeTruthy()
    expect(within(dialog).getByText('HIGH')).toBeTruthy()
  })

  describe('integrity from the backend summary', () => {
    const baseAttempt = {
      id: 'attempt-9',
      test_title: 'Integrity Exam',
      user_name: 'Alan Turing',
      status: 'SUBMITTED',
      started_at: '2026-03-06T10:00:00Z',
      submitted_at: '2026-03-06T10:30:00Z',
      precheck_passed_at: '2026-03-06T09:58:00Z',
    }

    function setup({ attempt = {}, events = [], summary = emptySummary(), others = [] } = {}) {
      const merged = { ...baseAttempt, ...attempt }
      attemptsMock.mockResolvedValue({ data: [merged, ...others] })
      getAttemptMock.mockResolvedValue({ data: merged })
      getAttemptEventsMock.mockResolvedValue({ data: events })
      if (summary instanceof Error) getAttemptSummaryMock.mockRejectedValue(summary)
      else getAttemptSummaryMock.mockResolvedValue({ data: summary })
      render(
        <MemoryRouter
          initialEntries={['/admin/attempt-analysis']}
          future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
        >
          <Routes>
            <Route path="/admin/attempt-analysis" element={<AdminAttemptAnalysis />} />
          </Routes>
        </MemoryRouter>,
      )
    }

    const metricValue = (label) => screen.getByText(label, { selector: 'div[class*="metricLabel"]' }).previousSibling.textContent

    it('shows No proctoring data, not 91% or 100%, when only the timeout note exists', async () => {
      setup({
        attempt: { precheck_passed_at: null },
        events: [{ id: 'e1', event_type: 'AUTO_SUBMITTED_TIMEOUT', severity: 'MEDIUM', occurred_at: '2026-03-06T10:30:00Z' }],
      })
      await waitFor(() => expect(screen.getByText('Alan Turing')).toBeTruthy())
      expect(screen.getAllByText('No proctoring data').length).toBe(2)
      expect(screen.queryByText('91%')).toBeNull()
      expect(screen.queryByText('100%')).toBeNull()
      expect(metricValue('Violations')).toBe('0')
      expect(getAttemptSummaryMock).toHaveBeenCalledWith('attempt-9', expect.objectContaining({ signal: expect.any(AbortSignal) }))
    })

    it('shows In progress while the attempt is still running', async () => {
      setup({ attempt: { status: 'IN_PROGRESS', submitted_at: null } })
      await waitFor(() => expect(screen.getByText('Alan Turing')).toBeTruthy())
      expect(screen.getAllByText('In progress').length).toBe(2)
      expect(screen.queryByText('100%')).toBeNull()
    })

    it('computes integrity and violations from the summary and keeps raw rows in the timeline', async () => {
      setup({
        events: [
          { id: 'e1', event_type: 'VIDEO_UPLOAD_PROGRESS', severity: 'LOW', occurred_at: '2026-03-06T10:01:00Z' },
          { id: 'e2', event_type: 'VIDEO_UPLOAD_FAILED', severity: 'MEDIUM', occurred_at: '2026-03-06T10:02:00Z' },
          { id: 'e3', event_type: 'EYE_MOVEMENT', severity: 'MEDIUM', occurred_at: '2026-03-06T10:03:00Z' },
        ],
        summary: emptySummary({ total_events: 1, severity_counts: { HIGH: 0, MEDIUM: 1, LOW: 0 } }),
      })
      await waitFor(() => expect(screen.getAllByText('91%').length).toBe(2))
      expect(metricValue('Violations')).toBe('1')
      // Per-type table lists only the violation row.
      const table = screen.getByRole('table')
      expect(within(table).getAllByRole('row').length).toBe(2)
      fireEvent.click(screen.getByRole('button', { name: 'Timeline' }))
      expect(document.querySelectorAll('[class*="timelineEvent"]').length).toBe(3)
    })

    it('does not count LOW severity in the integrity score', async () => {
      setup({ summary: emptySummary({ total_events: 3, severity_counts: { HIGH: 1, MEDIUM: 0, LOW: 2 } }) })
      await waitFor(() => expect(screen.getAllByText('82%').length).toBe(2))
    })

    it('keeps the timeout row in the timeline with the neutral info class', async () => {
      setup({
        events: [{ id: 'e1', event_type: 'AUTO_SUBMITTED_TIMEOUT', severity: 'MEDIUM', occurred_at: '2026-03-06T10:30:00Z' }],
        summary: emptySummary(),
      })
      await waitFor(() => expect(screen.getByText('Alan Turing')).toBeTruthy())
      fireEvent.click(screen.getByRole('button', { name: 'Timeline' }))
      const row = document.querySelector('[class*="timelineEvent"]')
      expect(row.className).toMatch(/eventInfo/)
      expect(row.className).not.toMatch(/eventMedium/)
    })

    it('shows a dash and the partial-load warning when the summary fails, without using raw events', async () => {
      setup({
        events: [{ id: 'e1', event_type: 'EYE_MOVEMENT', severity: 'HIGH', occurred_at: '2026-03-06T10:03:00Z' }],
        summary: new Error('summary unavailable'),
      })
      await waitFor(() => expect(screen.getByText('Alan Turing')).toBeTruthy())
      expect(screen.getAllByText('—').length).toBeGreaterThan(0)
      expect(screen.queryByText('82%')).toBeNull()
      expect(screen.getByText(/Some analysis data could not be loaded. Retry to refresh./)).toBeTruthy()
    })

    it('keeps the counts after rejecting a certificate and refetching', async () => {
      const attempt = { certificate_issue_rule: 'AFTER_PROCTORING_REVIEW', certificate_review_status: 'PENDING' }
      const summary = emptySummary({ total_events: 1, severity_counts: { HIGH: 0, MEDIUM: 1, LOW: 0 } })
      const eye = { id: 'e3', event_type: 'EYE_MOVEMENT', severity: 'MEDIUM', occurred_at: '2026-03-06T10:03:00Z' }
      setup({ attempt, events: [eye], summary })
      reviewAttemptCertificateMock.mockResolvedValue({ data: { ...baseAttempt, ...attempt, certificate_review_status: 'REJECTED' } })
      await waitFor(() => expect(screen.getAllByText('91%').length).toBe(2))

      getAttemptEventsMock.mockResolvedValue({
        data: [eye, { id: 'e4', event_type: 'CERTIFICATE_REVIEW_REJECTED', severity: 'MEDIUM', occurred_at: '2026-03-06T10:40:00Z' }],
      })
      fireEvent.click(screen.getByRole('button', { name: 'Reject certificate' }))

      await waitFor(() => expect(getAttemptSummaryMock).toHaveBeenCalledTimes(2))
      await waitFor(() => expect(getAttemptEventsMock).toHaveBeenCalledTimes(2))
      await waitFor(() => expect(screen.getByText('Certificate release rejected after proctoring review.', { exact: false })).toBeTruthy())
      expect(screen.getAllByText('91%').length).toBe(2)
      expect(metricValue('Violations')).toBe('1')
    })

    it('keeps a newly selected attempt when the certificate refetch of the previous one lands late', async () => {
      const attempt = { certificate_issue_rule: 'AFTER_PROCTORING_REVIEW', certificate_review_status: 'PENDING' }
      const other = { ...baseAttempt, id: 'attempt-10', user_name: 'Ada Lovelace' }
      setup({ attempt, others: [other] })
      reviewAttemptCertificateMock.mockResolvedValue({ data: { ...baseAttempt, ...attempt, certificate_review_status: 'REJECTED' } })
      await waitFor(() => expect(screen.getByText('Alan Turing')).toBeTruthy())

      // The refetch after the decision hangs until the admin has moved on.
      let releaseSummary
      getAttemptSummaryMock.mockImplementationOnce(() => new Promise((resolve) => { releaseSummary = resolve }))
      fireEvent.click(screen.getByRole('button', { name: 'Reject certificate' }))
      await waitFor(() => expect(getAttemptSummaryMock).toHaveBeenCalledTimes(2))

      getAttemptMock.mockResolvedValue({ data: other })
      getAttemptSummaryMock.mockResolvedValue({ data: emptySummary() })
      fireEvent.change(screen.getByRole('combobox'), { target: { value: 'attempt-10' } })
      await waitFor(() => expect(screen.getAllByText('100%').length).toBe(2))

      releaseSummary({ data: emptySummary({ total_events: 1, severity_counts: { HIGH: 0, MEDIUM: 1, LOW: 0 } }) })
      await new Promise((resolve) => setTimeout(resolve, 50))
      expect(screen.getAllByText('100%').length).toBe(2)
      expect(screen.queryByText('91%')).toBeNull()
      expect(screen.queryByText('Certificate release rejected after proctoring review.', { exact: false })).toBeNull()
    })
  })
})
