import { describe, expect, it } from 'vitest'

import { computeTimeLeft, serverOffsetFromDateHeader } from './examTimer'

describe('computeTimeLeft', () => {
  const deadline = Date.parse('2026-03-07T10:10:00Z')

  it('counts whole seconds to the deadline on the server clock', () => {
    const now = Date.parse('2026-03-07T10:00:00Z')
    expect(computeTimeLeft(deadline, 0, now)).toBe(600)
    // The server clock is 120 s ahead of this device.
    expect(computeTimeLeft(deadline, 120000, now)).toBe(480)
  })

  it('rounds a partial second up so 00:00 means the deadline passed', () => {
    expect(computeTimeLeft(deadline, 0, deadline - 1)).toBe(1)
    expect(computeTimeLeft(deadline, 0, deadline)).toBe(0)
  })

  it('never goes below zero', () => {
    expect(computeTimeLeft(deadline, 0, deadline + 60000)).toBe(0)
  })

  it('treats a missing offset as zero', () => {
    expect(computeTimeLeft(deadline, undefined, deadline - 5000)).toBe(5)
  })
})

describe('serverOffsetFromDateHeader', () => {
  const now = Date.parse('2026-03-07T10:00:00Z')

  it('returns how far the server clock is ahead of this device', () => {
    expect(serverOffsetFromDateHeader('Sat, 07 Mar 2026 10:02:00 GMT', now)).toBe(120000)
    expect(serverOffsetFromDateHeader('Sat, 07 Mar 2026 09:59:00 GMT', now)).toBe(-60000)
  })

  it('falls back to 0 when the header is missing or unreadable', () => {
    expect(serverOffsetFromDateHeader(undefined, now)).toBe(0)
    expect(serverOffsetFromDateHeader('', now)).toBe(0)
    expect(serverOffsetFromDateHeader('not a date', now)).toBe(0)
  })
})
