import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import useCooldown from './useCooldown'

describe('useCooldown', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  it('counts down to zero and stops ticking', () => {
    const { result } = renderHook(() => useCooldown())
    expect(result.current.secondsLeft).toBe(0)

    act(() => result.current.start(3))
    expect(result.current.secondsLeft).toBe(3)
    act(() => { vi.advanceTimersByTime(1000) })
    expect(result.current.secondsLeft).toBe(2)
    act(() => { vi.advanceTimersByTime(2000) })
    expect(result.current.secondsLeft).toBe(0)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('restarting replaces the running countdown', () => {
    const { result } = renderHook(() => useCooldown())
    act(() => result.current.start(10))
    act(() => { vi.advanceTimersByTime(4000) })
    act(() => result.current.start(60))
    expect(result.current.secondsLeft).toBe(60)
    expect(vi.getTimerCount()).toBe(1)
  })

  it('leaves no timers behind after unmount', () => {
    const { result, unmount } = renderHook(() => useCooldown())
    act(() => result.current.start(60))
    expect(vi.getTimerCount()).toBe(1)
    unmount()
    expect(vi.getTimerCount()).toBe(0)
  })
})
