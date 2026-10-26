import { beforeEach, describe, expect, it, vi } from 'vitest'

import { clearAttemptId, getAttemptId, getAttemptTestId, setAttemptId, setAttemptTestId } from './attemptSession'

describe('attemptSession', () => {
  beforeEach(() => {
    window.sessionStorage.clear()
    vi.clearAllMocks()
  })

  it('stores, returns, and removes the active attempt id', () => {
    expect(getAttemptId()).toBeNull()

    setAttemptId('attempt-123')
    expect(getAttemptId()).toBe('attempt-123')

    clearAttemptId()
    expect(getAttemptId()).toBeNull()
  })

  it('keeps the test id next to the attempt and clears both together', () => {
    expect(getAttemptTestId()).toBeNull()

    setAttemptId('attempt-123')
    setAttemptTestId('exam-9')
    expect(getAttemptTestId()).toBe('exam-9')

    clearAttemptId()
    expect(getAttemptId()).toBeNull()
    expect(getAttemptTestId()).toBeNull()
  })
})
