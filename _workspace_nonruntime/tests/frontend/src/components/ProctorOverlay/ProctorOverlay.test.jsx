import React from 'react'
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import ProctorOverlay from './ProctorOverlay'

vi.mock('../../services/proctoring.service', () => ({
  proctoringPing: vi.fn(() => Promise.resolve({ data: {} })),
}))

vi.mock('../../utils/audioCapture', () => ({
  startAudioCapture: vi.fn(() => Promise.resolve()),
  stopAudioCapture: vi.fn(),
}))

vi.mock('../../utils/screenCapture', () => ({
  requestEntireScreenShare: vi.fn(() => Promise.reject(new Error('not used'))),
}))

class FakeWebSocket {
  static CONNECTING = 0
  static OPEN = 1
  static CLOSING = 2
  static CLOSED = 3
  static instances = []

  constructor(url) {
    this.url = url
    this.readyState = FakeWebSocket.OPEN
    this.sent = []
    FakeWebSocket.instances.push(this)
  }

  send(payload) {
    this.sent.push(payload)
  }

  close() {
    this.readyState = FakeWebSocket.CLOSED
  }

  emit(message) {
    this.onmessage?.({ data: JSON.stringify(message) })
  }
}

// alert_rules turns on live monitoring without camera or microphone capture.
const CONFIG = { alert_rules: [{ event_type: 'TAB_SWITCH' }] }

describe('ProctorOverlay paused message (N1e)', () => {
  const OriginalWebSocket = window.WebSocket

  beforeEach(() => {
    FakeWebSocket.instances = []
    window.WebSocket = FakeWebSocket
    globalThis.WebSocket = FakeWebSocket
  })

  afterEach(() => {
    cleanup()
    window.WebSocket = OriginalWebSocket
    globalThis.WebSocket = OriginalWebSocket
  })

  it('calls onPaused when the server reports the attempt is paused', () => {
    const onPaused = vi.fn()
    render(<ProctorOverlay attemptId="attempt-1" token="token-1" config={CONFIG} onPaused={onPaused} />)

    expect(FakeWebSocket.instances).toHaveLength(1)
    act(() => {
      FakeWebSocket.instances[0].emit({ type: 'paused', detail: 'Attempt is paused' })
    })

    expect(onPaused).toHaveBeenCalledTimes(1)
    expect(onPaused).toHaveBeenCalledWith('Attempt is paused')
  })

  it('uses the latest onPaused without reconnecting the socket', () => {
    const first = vi.fn()
    const second = vi.fn()
    const { rerender } = render(<ProctorOverlay attemptId="attempt-1" token="token-1" config={CONFIG} onPaused={first} />)

    rerender(<ProctorOverlay attemptId="attempt-1" token="token-1" config={CONFIG} onPaused={second} />)
    act(() => {
      FakeWebSocket.instances[0].emit({ type: 'paused' })
    })

    expect(FakeWebSocket.instances).toHaveLength(1)
    expect(first).not.toHaveBeenCalled()
    expect(second).toHaveBeenCalledTimes(1)
  })
})
