import React from 'react'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter, Route, Routes } from 'react-router-dom'

import AdminLiveMonitor from './AdminLiveMonitor'

const apiGetMock = vi.fn()
const authState = vi.hoisted(() => ({ token: 'token-123' }))

vi.mock('../../../hooks/useAuth', () => ({
  default: () => ({
    tokens: { access_token: authState.token },
  }),
}))

vi.mock('../../../services/api', () => ({
  default: {
    get: (...args) => apiGetMock(...args),
  },
}))

class FakeWebSocket {
  static instances = []

  constructor(url) {
    this.url = url
    this.close = vi.fn()
    FakeWebSocket.instances.push(this)
  }
}

const watchingTree = () => (
  <MemoryRouter initialEntries={['/admin/live-monitor?attempt=x']} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
    <Routes>
      <Route path="/admin/live-monitor" element={<AdminLiveMonitor />} />
      <Route path="/access-denied" element={<div>Access denied route</div>} />
    </Routes>
  </MemoryRouter>
)

const renderWatching = () => render(watchingTree())

describe('AdminLiveMonitor', () => {
  const originalWebSocket = global.WebSocket

  beforeEach(() => {
    vi.clearAllMocks()
    FakeWebSocket.instances = []
    authState.token = 'token-123'
    global.WebSocket = FakeWebSocket
    apiGetMock.mockResolvedValue({ data: { active_sessions: [] } })
  })

  afterEach(() => {
    cleanup()
    global.WebSocket = originalWebSocket
    vi.useRealTimers()
  })

  it('redirects to access denied when live-monitor access is forbidden', async () => {
    apiGetMock.mockRejectedValue({ response: { status: 403 } })

    render(
      <MemoryRouter initialEntries={['/admin/live-monitor']} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <Routes>
          <Route path="/admin/live-monitor" element={<AdminLiveMonitor />} />
          <Route path="/access-denied" element={<div>Access denied route</div>} />
        </Routes>
      </MemoryRouter>,
    )

    await waitFor(() => expect(screen.getByText('Access denied route')).toBeTruthy())
  })

  it('checks live-monitor access once even when a deep-linked attempt is set', async () => {
    renderWatching()

    await waitFor(() => expect(apiGetMock).toHaveBeenCalledWith('/proctoring/admin/live'))
    expect(apiGetMock).toHaveBeenCalledTimes(1)
  })

  it('stops and shows the no-permission text when a pre-open close is a 403', async () => {
    apiGetMock
      .mockResolvedValueOnce({ data: { active_sessions: [] } })
      .mockRejectedValue({ response: { status: 403 } })
    renderWatching()

    await waitFor(() => expect(FakeWebSocket.instances).toHaveLength(1))
    act(() => FakeWebSocket.instances[0].onclose({ code: 1006 }))

    await waitFor(() => expect(screen.getByText("You don't have permission to watch this session")).toBeTruthy())
    expect(apiGetMock).toHaveBeenCalledTimes(2)
    expect(FakeWebSocket.instances).toHaveLength(1)
  })

  it('does not reconnect after a 4404 close and keeps the backend error message', async () => {
    renderWatching()

    await waitFor(() => expect(FakeWebSocket.instances).toHaveLength(1))
    const ws = FakeWebSocket.instances[0]
    act(() => ws.onmessage({ data: JSON.stringify({ type: 'error', detail: 'Attempt not found' }) }))
    act(() => ws.onclose({ code: 4404 }))

    expect(screen.getByText('Attempt not found')).toBeTruthy()
    await new Promise((resolve) => setTimeout(resolve, 1200))
    expect(FakeWebSocket.instances).toHaveLength(1)
    expect(apiGetMock).toHaveBeenCalledTimes(1)
    expect(screen.getByText('Attempt not found')).toBeTruthy()
  })

  it('does not reconnect after a 4403 close', async () => {
    renderWatching()

    await waitFor(() => expect(FakeWebSocket.instances).toHaveLength(1))
    act(() => FakeWebSocket.instances[0].onclose({ code: 4403 }))

    expect(screen.getByText("You don't have permission to watch this session")).toBeTruthy()
    await new Promise((resolve) => setTimeout(resolve, 1200))
    expect(FakeWebSocket.instances).toHaveLength(1)
  })

  it('probes access only once across retries, and retries when the probe succeeds', async () => {
    renderWatching()

    await waitFor(() => expect(FakeWebSocket.instances).toHaveLength(1))
    act(() => FakeWebSocket.instances[0].onclose({ code: 1006 }))
    await waitFor(() => expect(screen.getByText(/reconnecting/i)).toBeTruthy())
    await waitFor(() => expect(FakeWebSocket.instances).toHaveLength(2), { timeout: 3000 })
    act(() => FakeWebSocket.instances[1].onclose({ code: 1006 }))
    await waitFor(() => expect(FakeWebSocket.instances).toHaveLength(3), { timeout: 4000 })

    expect(apiGetMock).toHaveBeenCalledTimes(2)
  })

  it('does not retry after unmount', async () => {
    renderWatching()

    await waitFor(() => expect(FakeWebSocket.instances).toHaveLength(1))
    const ws = FakeWebSocket.instances[0]
    act(() => ws.onclose({ code: 1006 }))
    await waitFor(() => expect(screen.getByText(/reconnecting/i)).toBeTruthy())
    cleanup()
    await new Promise((resolve) => setTimeout(resolve, 1500))

    expect(FakeWebSocket.instances).toHaveLength(1)
  })

  it('does not reconnect the previous connection once the token is refreshed', async () => {
    // The access probe for the first connection is still pending when the token changes.
    let releaseProbe
    apiGetMock
      .mockResolvedValueOnce({ data: { active_sessions: [] } })
      .mockImplementationOnce(() => new Promise((resolve) => { releaseProbe = resolve }))
    const { rerender } = renderWatching()

    await waitFor(() => expect(FakeWebSocket.instances).toHaveLength(1))
    const first = FakeWebSocket.instances[0]
    act(() => first.onclose({ code: 1006 }))
    await waitFor(() => expect(apiGetMock).toHaveBeenCalledTimes(2))

    authState.token = 'token-456'
    rerender(watchingTree())
    await waitFor(() => expect(FakeWebSocket.instances).toHaveLength(2))
    expect(FakeWebSocket.instances[1].url).toContain('token-456')

    // Late events from the first connection must not open another socket.
    act(() => first.onclose({ code: 1006 }))
    await act(async () => { releaseProbe({ data: { active_sessions: [] } }) })
    await new Promise((resolve) => setTimeout(resolve, 1500))

    expect(FakeWebSocket.instances).toHaveLength(2)
  })
})
