import React from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'

import VerifyIdentityPage from './VerifyIdentityPage'
import { precheckAttempt } from '../../services/attempt.service'
import { resolveAttempt } from '../../utils/journeyAttempt'
import { clearAttemptId } from '../../utils/attemptSession'

const getTestMock = vi.fn()
const getUserMediaMock = vi.fn()
const requestFullscreenMock = vi.fn()
let fullscreenElement = null

vi.mock('../../services/test.service', () => ({
  getTest: (...args) => getTestMock(...args),
}))

vi.mock('../../services/attempt.service', () => ({
  precheckAttempt: vi.fn(),
}))

vi.mock('../../utils/journeyAttempt', () => ({
  resolveAttempt: vi.fn(),
}))

vi.mock('../../utils/attemptSession', () => ({
  setAttemptId: vi.fn(),
  clearAttemptId: vi.fn(),
}))

vi.mock('../../components/ExamJourneyStepper/ExamJourneyStepper', () => ({
  default: () => <div>Stepper</div>,
}))

function LocationProbe() {
  const location = useLocation()
  return <div data-testid="location">{location.pathname}</div>
}

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/tests/test-1/verify-identity']} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <Routes>
        <Route path="/tests/:testId/verify-identity" element={<VerifyIdentityPage />} />
        <Route path="/tests/:testId/rules" element={<LocationProbe />} />
      </Routes>
    </MemoryRouter>,
  )
}

describe('VerifyIdentityPage', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    fullscreenElement = null
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: getUserMediaMock.mockResolvedValue({
          getTracks: () => [{ stop: vi.fn() }],
        }),
      },
    })
    Object.defineProperty(document, 'fullscreenElement', {
      configurable: true,
      get: () => fullscreenElement,
    })
    requestFullscreenMock.mockImplementation(async () => {
      fullscreenElement = document.documentElement
      document.dispatchEvent(new Event('fullscreenchange'))
    })
    Object.defineProperty(document.documentElement, 'requestFullscreen', {
      configurable: true,
      value: requestFullscreenMock,
    })
  })

  afterEach(() => {
    cleanup()
  })

  it('retries requirement loading and keeps confirmation disabled until evidence is ready', async () => {
    getTestMock
      .mockRejectedValueOnce(new Error('config unavailable'))
      .mockResolvedValueOnce({
        data: {
          id: 'test-1',
          proctoring_config: {
            identity_required: true,
            camera_required: true,
            lighting_required: false,
          },
        },
      })

    renderPage()

    await waitFor(() => expect(screen.getByText('Could not load verification requirements. Please refresh and try again.')).toBeTruthy())
    const confirmButton = screen.getByRole('button', { name: 'Confirm & Continue' })
    expect(confirmButton.disabled).toBe(true)

    fireEvent.click(screen.getByRole('button', { name: 'Reload verification requirements' }))

    await waitFor(() => expect(screen.getByRole('button', { name: 'Capture selfie from live camera' })).toBeTruthy())
    expect(screen.getByRole('button', { name: 'Upload ID image' }).disabled).toBe(false)
    expect(screen.getByRole('button', { name: 'Confirm & Continue' }).disabled).toBe(true)
  })

  it('defers fullscreen recovery prompts until the live attempt when screen recording is required', async () => {
    fullscreenElement = document.documentElement
    getTestMock.mockResolvedValueOnce({
      data: {
        id: 'test-1',
        proctoring_config: {
          identity_required: true,
          camera_required: true,
          fullscreen_required: true,
          lighting_required: false,
        },
      },
    })

    renderPage()

    await waitFor(() => expect(screen.getByRole('button', { name: 'Upload ID image' }).disabled).toBe(false))

    fireEvent.click(screen.getByRole('button', { name: 'Upload ID image' }))
    fullscreenElement = null
    document.dispatchEvent(new Event('fullscreenchange'))

    await waitFor(() => expect(screen.queryByText(/opening the browser file picker can exit fullscreen/i)).toBeNull())
    expect(screen.queryByRole('button', { name: 'Return to fullscreen' })).toBeNull()
    expect(requestFullscreenMock).not.toHaveBeenCalled()
  })

  describe('confirm error handling', () => {
    const identityConfig = {
      data: {
        id: 'test-1',
        proctoring_config: { identity_required: true, camera_required: true, lighting_required: false },
      },
    }

    async function readyToConfirm() {
      getTestMock.mockResolvedValue(identityConfig)
      resolveAttempt.mockResolvedValue('attempt-1')
      const { container } = renderPage()
      await waitFor(() => expect(screen.getByRole('button', { name: 'Upload ID image' }).disabled).toBe(false))
      const video = container.querySelector('video')
      Object.defineProperty(video, 'videoWidth', { configurable: true, value: 640 })
      Object.defineProperty(video, 'videoHeight', { configurable: true, value: 480 })
      fireEvent.loadedMetadata(video)
      await waitFor(() => expect(screen.getByRole('button', { name: 'Capture selfie from live camera' }).disabled).toBe(false))
      fireEvent.click(screen.getByRole('button', { name: 'Capture selfie from live camera' }))
      const file = new File(['x'], 'id.png', { type: 'image/png' })
      fireEvent.change(container.querySelector('input[type="file"]'), { target: { files: [file] } })
      await waitFor(() => expect(screen.getByRole('button', { name: 'Confirm & Continue' }).disabled).toBe(false))
    }

    async function confirmAndWaitForPrecheck() {
      fireEvent.click(screen.getByRole('button', { name: 'Confirm & Continue' }))
      await waitFor(() => expect(precheckAttempt).toHaveBeenCalled())
    }

    const confirmEnabled = () => screen.getByRole('button', { name: 'Confirm & Continue' }).disabled === false

    beforeEach(() => {
      sessionStorage.clear()
      HTMLCanvasElement.prototype.getContext = vi.fn(() => ({
        drawImage: vi.fn(),
        getImageData: () => ({ data: new Uint8ClampedArray([100, 100, 100, 255]) }),
      }))
      HTMLCanvasElement.prototype.toDataURL = vi.fn(() => 'data:image/jpeg;base64,AAAA')
    })

    it('shows the network message when the request has no response', async () => {
      await readyToConfirm()
      precheckAttempt.mockRejectedValue(Object.assign(new Error('Network Error'), { isNetworkError: true }))
      await confirmAndWaitForPrecheck()
      await waitFor(() => expect(screen.getByText(/could not reach the server/i)).toBeTruthy())
      expect(confirmEnabled()).toBe(true)
      expect(screen.queryByText(/retake your photo and try again/i)).toBeNull()
    })

    it('shows the timeout message for ECONNABORTED', async () => {
      await readyToConfirm()
      precheckAttempt.mockRejectedValue(Object.assign(new Error('timeout'), { code: 'ECONNABORTED', isNetworkError: true, isTimeout: true }))
      await confirmAndWaitForPrecheck()
      await waitFor(() => expect(screen.getByText(/took too long to finish/i)).toBeTruthy())
      expect(confirmEnabled()).toBe(true)
    })

    it('shows the server message and never the raw 500 detail', async () => {
      await readyToConfirm()
      precheckAttempt.mockRejectedValue({ response: { status: 500, data: { detail: 'Internal server error' } } })
      await confirmAndWaitForPrecheck()
      await waitFor(() => expect(screen.getByText(/something went wrong on our side/i)).toBeTruthy())
      expect(screen.queryByText('Internal server error')).toBeNull()
      expect(confirmEnabled()).toBe(true)
    })

    it('ignores canceled requests', async () => {
      await readyToConfirm()
      precheckAttempt.mockRejectedValue(Object.assign(new Error('canceled'), { isCanceled: true, isNetworkError: true }))
      await confirmAndWaitForPrecheck()
      await waitFor(() => expect(confirmEnabled()).toBe(true))
      expect(screen.queryByText(/could not reach the server/i)).toBeNull()
      expect(screen.queryByText(/identity check failed/i)).toBeNull()
    })

    it('restarts the attempt once on 409 and continues to the rules page', async () => {
      await readyToConfirm()
      precheckAttempt
        .mockRejectedValueOnce({ response: { status: 409, data: { detail: 'attempt_no_longer_active' } } })
        .mockResolvedValueOnce({ data: { all_pass: true } })
      await confirmAndWaitForPrecheck()
      await waitFor(() => expect(screen.getByTestId('location').textContent).toBe('/tests/test-1/rules'))
      expect(clearAttemptId).toHaveBeenCalledTimes(1)
      expect(resolveAttempt).toHaveBeenCalledTimes(2)
      expect(precheckAttempt).toHaveBeenCalledTimes(2)
    })

    it('shows the restarted message when the 409 retry also fails', async () => {
      await readyToConfirm()
      precheckAttempt.mockRejectedValue({ response: { status: 409, data: { detail: 'attempt_no_longer_active' } } })
      await confirmAndWaitForPrecheck()
      await waitFor(() => expect(screen.getByText(/your session was reset/i)).toBeTruthy())
      expect(precheckAttempt).toHaveBeenCalledTimes(2)
      expect(screen.queryByText('attempt_no_longer_active')).toBeNull()
      expect(confirmEnabled()).toBe(true)
    })

    it('shows the detail with a retake hint on a 400 image error and highlights the photo buttons', async () => {
      await readyToConfirm()
      precheckAttempt.mockRejectedValue({ response: { status: 400, data: { detail: 'Unable to read images' } } })
      await confirmAndWaitForPrecheck()
      await waitFor(() => expect(screen.getByText(/Unable to read images/)).toBeTruthy())
      expect(screen.getByText(/Retake your photos or upload a clearer JPG\/PNG/)).toBeTruthy()
      expect(screen.getByRole('button', { name: 'Retake identity photos' }).className).toMatch(/Attention/)
      expect(screen.getByRole('button', { name: 'Upload ID image' }).className).toMatch(/Attention/)
      expect(confirmEnabled()).toBe(true)
    })

    it('shows the 503 detail and keeps Confirm enabled', async () => {
      await readyToConfirm()
      precheckAttempt.mockRejectedValue({ response: { status: 503, data: { detail: 'Identity check is temporarily unavailable' } } })
      await confirmAndWaitForPrecheck()
      await waitFor(() => expect(screen.getByText('Identity check is temporarily unavailable')).toBeTruthy())
      expect(screen.queryByText(/Retake your photos or upload/)).toBeNull()
      expect(confirmEnabled()).toBe(true)
    })

    it('stores a resolve 400 as the journey start error and moves to the rules page whatever its language', async () => {
      await readyToConfirm()
      const detail = 'تم الوصول إلى الحد الأقصى للمحاولات'
      resolveAttempt.mockRejectedValue({ response: { status: 400, data: { detail } } })
      fireEvent.click(screen.getByRole('button', { name: 'Confirm & Continue' }))
      await waitFor(() => expect(screen.getByTestId('location').textContent).toBe('/tests/test-1/rules'))
      expect(sessionStorage.getItem('journey_start_error:test-1')).toBe(detail)
      expect(precheckAttempt).not.toHaveBeenCalled()
    })

    it('shows a resolve 404 inline instead of leaving the page', async () => {
      await readyToConfirm()
      resolveAttempt.mockRejectedValue({ response: { status: 404, data: { detail: 'Test not found' } } })
      fireEvent.click(screen.getByRole('button', { name: 'Confirm & Continue' }))
      await waitFor(() => expect(screen.getByText('Test not found')).toBeTruthy())
      expect(sessionStorage.getItem('journey_start_error:test-1')).toBeNull()
      expect(confirmEnabled()).toBe(true)
    })

    it('keeps a precheck 400 inline rather than treating it as a resolve limit', async () => {
      await readyToConfirm()
      precheckAttempt.mockRejectedValue({ response: { status: 400, data: { detail: 'Invalid image data' } } })
      await confirmAndWaitForPrecheck()
      await waitFor(() => expect(screen.getByText(/Invalid image data/)).toBeTruthy())
      expect(sessionStorage.getItem('journey_start_error:test-1')).toBeNull()
      expect(screen.queryByTestId('location')).toBeNull()
    })
  })
})
