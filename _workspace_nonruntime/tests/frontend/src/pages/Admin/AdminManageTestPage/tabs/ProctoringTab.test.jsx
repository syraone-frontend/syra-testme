import React from 'react'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import ProctoringTab from './ProctoringTab'

// Same shape as the shared test override, but fixed to Arabic.
vi.mock('../../../../hooks/useLanguage', async () => {
  const en = (await import('../../../../locales/en.json')).default
  const ar = (await import('../../../../locales/ar.json')).default
  const context = {
    lang: 'ar',
    t: (key) => ar[key] ?? en[key] ?? key,
    setLanguage: () => {},
    dir: 'rtl',
    fontFamily: null,
    languages: [],
  }
  return { LanguageProvider: ({ children }) => children, default: () => context }
})

function renderTab(row) {
  return render(
    <ProctoringTab
      exam={{ title: 'Exam' }}
      sessions={[]}
      selectedSession=""
      setSelectedSession={() => {}}
      monitoringSummaryCards={[]}
      view="candidate_monitoring"
      setView={() => {}}
      filteredRows={[row]}
      attemptRows={[row]}
      bulkBusy={false}
      bulkAction=""
      handleBulkPauseResume={() => {}}
      loadAll={() => {}}
      loading={false}
      clearMonitoringFilters={() => {}}
      monitoringHasFilters={false}
      navigate={() => {}}
      examId="exam-1"
      showFilters={false}
      setShowFilters={() => {}}
      search={{}}
      setSearch={() => {}}
      rowBusy={{}}
      handlePauseResume={() => {}}
      handleOpenReport={() => {}}
      handleOpenVideo={() => {}}
      users={[]}
      isArchived={false}
    />,
  )
}

describe('ProctoringTab upload cell', () => {
  afterEach(() => cleanup())

  it('renders the backend status label and sources in the active language', () => {
    const { container } = renderTab({
      id: 'r1',
      attemptId: 'a1',
      uploadPercent: 0,
      uploadStatus: 'error',
      uploadStatusLabel: 'Not uploaded',
      uploadSources: [
        { source: 'camera', label: 'Camera', progressPercent: 0 },
        { source: 'screen', label: 'Screen', progressPercent: 0 },
      ],
    })
    const meta = container.querySelector('[class*="videoUploadMeta"]')
    expect(meta.textContent).toContain('لم يتم الرفع')
    expect(meta.textContent).toContain('الكاميرا: 0%')
    expect(meta.textContent).toContain('الشاشة: 0%')
    expect(meta.textContent).not.toContain('Not uploaded')
  })

  it('falls back to a localized label when the row carries none', () => {
    const { container } = renderTab({ id: 'r2', attemptId: 'a2', uploadPercent: 0, uploadStatusLabel: '', uploadSources: [] })
    expect(container.querySelector('[class*="videoUploadMeta"]').textContent).toContain('لم يبدأ')
  })
})
