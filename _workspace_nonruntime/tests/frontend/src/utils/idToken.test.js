import { describe, expect, it } from 'vitest'
import { isValidIdToken } from './idToken'

describe('isValidIdToken', () => {
  it('accepts 6-24 alphanumerics with at least 4 digits', () => {
    expect(isValidIdToken('A1234567')).toBe(true)
    expect(isValidIdToken('1234')).toBe(false)
    expect(isValidIdToken('AB1234')).toBe(true)
    expect(isValidIdToken('1'.repeat(24))).toBe(true)
  })

  it('ignores non-alphanumeric characters when measuring', () => {
    expect(isValidIdToken('29-0101 1234')).toBe(true)
    expect(isValidIdToken('12-34-5')).toBe(false)
  })

  it('rejects too short, too long, or too few digits', () => {
    expect(isValidIdToken('12345')).toBe(false)
    expect(isValidIdToken('1'.repeat(25))).toBe(false)
    expect(isValidIdToken('ABCDEF123')).toBe(false)
  })

  it('rejects empty and non-string input', () => {
    expect(isValidIdToken('')).toBe(false)
    expect(isValidIdToken(undefined)).toBe(false)
    expect(isValidIdToken(null)).toBe(false)
  })
})
