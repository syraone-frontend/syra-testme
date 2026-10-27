import React from 'react'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { MemoryRouter } from 'react-router-dom'

import DashboardOperations from './DashboardOperations'

function renderOps(funnelStats) {
  return render(
    <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <DashboardOperations auditLog={[]} flaggedAttempts={[]} navigate={() => {}} funnelStats={funnelStats} />
    </MemoryRouter>,
  )
}

describe('DashboardOperations funnel', () => {
  afterEach(() => cleanup())

  it('shows attempts per learner instead of a percentage over 100', () => {
    const { container } = renderOps({ totalLearners: 5, totalAttempts: 6, completedAttempts: 4, passRate: 50 })
    const text = container.textContent
    expect(text).not.toMatch(/1\d\d% /)
    expect(screen.getAllByText(/1\.2 attempts per learner/).length).toBeGreaterThan(0)
    expect(screen.getAllByText(/67%/).length).toBeGreaterThan(0)
    expect(screen.getAllByText(/50%/).length).toBeGreaterThan(0)
  })

  it('shows a dash when there are no learners', () => {
    renderOps({ totalLearners: 0, totalAttempts: 0, completedAttempts: 0, passRate: 0 })
    expect(screen.getByText('Attempts per learner').previousSibling.textContent).toBe('—')
  })

  it('names the submitted step Attempt → Submitted', () => {
    renderOps({ totalLearners: 5, totalAttempts: 6, completedAttempts: 4, passRate: 50 })
    expect(screen.getByText('Attempt → Submitted')).toBeTruthy()
  })
})
