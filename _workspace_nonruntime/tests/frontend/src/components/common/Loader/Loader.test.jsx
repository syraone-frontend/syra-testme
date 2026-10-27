import React from 'react'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import Loader from './Loader'

afterEach(() => {
  cleanup()
})

describe('Loader branding', () => {
  it('shows VAR EXAM on the full-page loader', () => {
    render(<Loader fullPage />)
    expect(screen.getByText('VAR EXAM')).toBeTruthy()
    expect(screen.queryByText(/^syra$/i)).toBeNull()
  })
})
