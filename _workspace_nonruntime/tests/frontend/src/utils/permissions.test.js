import { describe, expect, it } from 'vitest'

import { DEFAULT_PERMISSION_ROWS } from './permissions'

describe('DEFAULT_PERMISSION_ROWS', () => {
  it('includes the proctoring.admin feature, admin-only', () => {
    expect(DEFAULT_PERMISSION_ROWS).toContainEqual({
      feature: 'proctoring.admin',
      admin: true,
      instructor: false,
      learner: false,
    })
    expect(DEFAULT_PERMISSION_ROWS).toHaveLength(18)
  })
})
