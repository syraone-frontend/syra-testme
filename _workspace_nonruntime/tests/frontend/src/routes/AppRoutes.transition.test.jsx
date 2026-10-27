import React, { useEffect } from 'react'
import { act, cleanup, render, screen } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthenticatedLayout } from './AppRoutes'

vi.mock('../hooks/useAuth', () => ({
  default: () => ({
    user: { id: 'user-1', role: 'LEARNER' },
    loading: false,
    hasPermission: () => true,
    permissionsLoading: false,
    permissionsError: '',
  }),
}))

vi.mock('../services/api', () => ({
  default: { get: vi.fn(() => Promise.resolve({ data: { mode: 'off', banner: '' } })) },
  cancelRouteScopedRequests: vi.fn(),
}))

vi.mock('../components/Navbar/Navbar', () => ({ default: () => null }))
vi.mock('../components/Sidebar/Sidebar', () => ({ default: () => null }))
vi.mock('../components/ScrollProgress/ScrollProgress', () => ({ default: () => null }))
vi.mock('../components/ScrollRestoration/ScrollRestoration', () => ({ default: () => null }))
vi.mock('../components/ScrollTopButton/ScrollTopButton', () => ({ default: () => null }))

const mounts = { a: 0, b: 0 }
const fetches = { a: 0, b: 0 }

function CountingPage({ name }) {
  useEffect(() => {
    mounts[name] += 1
    fetches[name] += 1
  }, [name])
  return <h1>Page {name.toUpperCase()}</h1>
}

function ThrowingPage() {
  throw new Error('page A crashed')
}

// Long enough for the old 0.35 s exit + 0.35 s enter to finish, so a page
// re-mounted by an exit animation would be counted. Passing does not depend on
// any animation finishing: page B must already be in the DOM right away.
const SETTLE_MS = 900

function settle() {
  return act(() => new Promise((resolve) => { setTimeout(resolve, SETTLE_MS) }))
}

function renderRouter(pageA) {
  const router = createMemoryRouter(
    [
      {
        element: <AuthenticatedLayout />,
        children: [
          { path: '/a', element: pageA },
          { path: '/b', element: <CountingPage name="b" /> },
        ],
      },
    ],
    { initialEntries: ['/a'], future: { v7_relativeSplatPath: true } },
  )
  render(<RouterProvider router={router} future={{ v7_startTransition: true }} />)
  return router
}

describe('Shell route transitions', () => {
  beforeEach(() => {
    mounts.a = 0
    mounts.b = 0
    fetches.a = 0
    fetches.b = 0
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  it('mounts the next page once and fetches once on A -> B', async () => {
    const router = renderRouter(<CountingPage name="a" />)
    expect(await screen.findByText('Page A')).toBeTruthy()
    const mainBefore = document.getElementById('app-main-content')

    await act(async () => {
      await router.navigate('/b')
    })

    expect(screen.getByText('Page B')).toBeTruthy()
    expect(screen.queryByText('Page A')).toBeNull()
    await settle()

    expect(mounts.b).toBe(1)
    expect(fetches.b).toBe(1)
    expect(mounts.a).toBe(1)
    expect(document.querySelectorAll('main')).toHaveLength(1)
    expect(document.getElementById('app-main-content')).toBe(mainBefore)
  })

  it('renders page B after page A crashed', async () => {
    // Keep the expected render error out of the test output.
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const swallow = (event) => event.preventDefault()
    window.addEventListener('error', swallow)
    try {
      const router = renderRouter(<ThrowingPage />)
      expect(await screen.findByRole('alert')).toBeTruthy()

      await act(async () => {
        await router.navigate('/b')
      })

      expect(screen.getByText('Page B')).toBeTruthy()
      expect(screen.queryByRole('alert')).toBeNull()
      expect(mounts.b).toBe(1)
    } finally {
      window.removeEventListener('error', swallow)
    }
  })
})
