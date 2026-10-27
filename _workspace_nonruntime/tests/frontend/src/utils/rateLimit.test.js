import { describe, expect, it } from 'vitest'

import { readRetryAfterSeconds } from './rateLimit'

describe('readRetryAfterSeconds', () => {
  it('returns null for non-429 errors', () => {
    expect(readRetryAfterSeconds({ response: { status: 500, headers: {} } })).toBeNull()
    expect(readRetryAfterSeconds(new Error('offline'))).toBeNull()
    expect(readRetryAfterSeconds(null)).toBeNull()
  })

  it('reads the Retry-After header on 429', () => {
    expect(readRetryAfterSeconds({ response: { status: 429, headers: { 'retry-after': '30' } } })).toBe(30)
  })

  it('falls back to 60 when the header is missing, unreadable or not positive', () => {
    expect(readRetryAfterSeconds({ response: { status: 429 } })).toBe(60)
    expect(readRetryAfterSeconds({ response: { status: 429, headers: {} } })).toBe(60)
    expect(readRetryAfterSeconds({ response: { status: 429, headers: { 'retry-after': 'abc' } } })).toBe(60)
    expect(readRetryAfterSeconds({ response: { status: 429, headers: { 'retry-after': '0' } } })).toBe(60)
  })
})
