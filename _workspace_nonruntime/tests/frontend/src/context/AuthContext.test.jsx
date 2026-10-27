import React, { useContext } from 'react'
import axios from 'axios'
import { act, cleanup, render, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthContext, AuthProvider } from './AuthContext'

vi.mock('axios', () => ({
  default: {
    get: vi.fn(),
    post: vi.fn(),
  },
}))

function base64Url(value) {
  return btoa(JSON.stringify(value)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_')
}

function makeToken(claims) {
  const exp = Math.floor(Date.now() / 1000) + 60 * 60
  return `${base64Url({ alg: 'HS256', typ: 'JWT' })}.${base64Url({ exp, ...claims })}.signature`
}

const USER_CLAIMS = { sub: 'user-1', role: 'ADMIN', user_id: 'ADM1', name: 'Admin', email: 'admin@example.com' }

let roleFromMe = 'ADMIN'
let latest = null

function Probe() {
  latest = useContext(AuthContext)
  return null
}

function permissionCalls() {
  return axios.get.mock.calls.filter(([url]) => String(url).includes('admin-settings/permissions/public'))
}

function meCalls() {
  return axios.get.mock.calls.filter(([url]) => String(url).includes('auth/me'))
}

async function renderSettled() {
  render(
    <AuthProvider>
      <Probe />
    </AuthProvider>,
  )
  await waitFor(() => {
    expect(latest.loading).toBe(false)
    expect(latest.permissionsLoading).toBe(false)
  })
}

describe('AuthProvider permissions fetch', () => {
  beforeEach(() => {
    roleFromMe = 'ADMIN'
    latest = null
    localStorage.clear()
    axios.get.mockReset()
    axios.post.mockReset()
    axios.get.mockImplementation(async (url) => {
      if (String(url).includes('auth/me')) {
        return {
          data: { id: 'user-1', role: roleFromMe, user_id: 'ADM1', name: 'Admin From Server', email: 'admin@example.com' },
        }
      }
      if (String(url).includes('admin-settings/permissions/public')) {
        return { data: { permissions: [] } }
      }
      throw new Error(`Unexpected GET ${url}`)
    })
  })

  afterEach(() => {
    cleanup()
    localStorage.clear()
  })

  it('fetches permissions/public once after auth/me resolves with the same id and role', async () => {
    localStorage.setItem('syra_tokens', JSON.stringify({ access_token: makeToken(USER_CLAIMS), refresh_token: makeToken({ sub: 'user-1' }) }))

    await renderSettled()

    expect(meCalls()).toHaveLength(1)
    expect(latest.user.name).toBe('Admin From Server')
    expect(permissionCalls()).toHaveLength(1)

    // A fresh user object with the same id/role does not refetch.
    act(() => {
      latest.setUser({ ...latest.user, name: 'Renamed' })
    })
    await waitFor(() => expect(latest.user.name).toBe('Renamed'))
    expect(permissionCalls()).toHaveLength(1)
  })

  it('fetches permissions/public again when the role changes', async () => {
    localStorage.setItem('syra_tokens', JSON.stringify({ access_token: makeToken(USER_CLAIMS), refresh_token: makeToken({ sub: 'user-1' }) }))

    await renderSettled()
    expect(permissionCalls()).toHaveLength(1)

    act(() => {
      latest.setUser({ ...latest.user, role: 'INSTRUCTOR' })
    })
    await waitFor(() => expect(permissionCalls()).toHaveLength(2))
    await waitFor(() => expect(latest.permissionsLoading).toBe(false))
  })

  it('fetches permissions/public again after login()', async () => {
    await renderSettled()
    expect(latest.user).toBeNull()
    expect(permissionCalls()).toHaveLength(0)

    const accessToken = makeToken({ ...USER_CLAIMS, sub: 'user-2', role: 'LEARNER' })
    act(() => {
      latest.login({ access_token: accessToken, refresh_token: makeToken({ sub: 'user-2' }) })
    })
    await waitFor(() => expect(latest.permissionsLoading).toBe(false))
    expect(permissionCalls()).toHaveLength(1)
    expect(permissionCalls()[0][1].headers.Authorization).toBe(`Bearer ${accessToken}`)
  })
})
