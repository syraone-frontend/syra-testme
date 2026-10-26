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

    describe('reasons and manual ID entry', () => {
      const idInput = (container) => container.querySelector('#identity-id-number')
      const failWith = (...failure_reasons) => precheckAttempt.mockResolvedValue({ data: { all_pass: false, failure_reasons } })

      async function ready() {
        getTestMock.mockResolvedValue(identityConfig)
        resolveAttempt.mockResolvedValue('attempt-1')
        const view = renderPage()
        await waitFor(() => expect(screen.getByRole('button', { name: 'Upload ID image' }).disabled).toBe(false))
        const video = view.container.querySelector('video')
        Object.defineProperty(video, 'videoWidth', { configurable: true, value: 640 })
        Object.defineProperty(video, 'videoHeight', { configurable: true, value: 480 })
        fireEvent.loadedMetadata(video)
        await waitFor(() => expect(screen.getByRole('button', { name: 'Capture selfie from live camera' }).disabled).toBe(false))
        fireEvent.click(screen.getByRole('button', { name: 'Capture selfie from live camera' }))
        const file = new File(['x'], 'id.png', { type: 'image/png' })
        fireEvent.change(view.container.querySelector('input[type="file"]'), { target: { files: [file] } })
        await waitFor(() => expect(screen.getByRole('button', { name: 'Confirm & Continue' }).disabled).toBe(false))
        return view
      }

      it('shows a localized sentence for IDENTITY_NOT_MATCHED', async () => {
        await ready()
        failWith('IDENTITY_NOT_MATCHED')
        await confirmAndWaitForPrecheck()
        await waitFor(() => expect(screen.getByText(/does not match your account/i)).toBeTruthy())
        expect(screen.queryByText('IDENTITY_NOT_MATCHED')).toBeNull()
      })

      it('shows generic text, not the raw code, for an unknown reason', async () => {
        await ready()
        failWith('SOMETHING_NEW')
        await confirmAndWaitForPrecheck()
        await waitFor(() => expect(screen.getByText(/could not complete the identity check/i)).toBeTruthy())
        expect(screen.queryByText('SOMETHING_NEW')).toBeNull()
      })

      it('shows one bullet, requires and focuses the ID field when both ID reasons come back', async () => {
        const { container } = await ready()
        failWith('ID_TEXT_MISSING_OR_INVALID', 'OCR_UNAVAILABLE_AND_MANUAL_ID_REQUIRED')
        await confirmAndWaitForPrecheck()
        await waitFor(() => expect(screen.getByText(/could not read the ID number/i)).toBeTruthy())
        expect(container.querySelectorAll('ul li')).toHaveLength(1)
        expect(document.activeElement).toBe(idInput(container))
        expect(screen.getByText(/Manual ID Required/)).toBeTruthy()
        expect(screen.queryByText(/Manual ID optional/)).toBeNull()
        expect(screen.queryByText('Automatic detection')).toBeNull()
        expect(idInput(container).getAttribute('aria-invalid')).toBe('true')
      })

      it('shows the inline hint for a short ID and sends no request', async () => {
        const { container } = await ready()
        fireEvent.change(idInput(container), { target: { value: '12345' } })
        expect(screen.getByText(/at least 4 digits/i)).toBeTruthy()
        fireEvent.click(screen.getByRole('button', { name: 'Confirm & Continue' }))
        await Promise.resolve()
        expect(precheckAttempt).not.toHaveBeenCalled()
        expect(resolveAttempt).not.toHaveBeenCalled()
        expect(document.activeElement).toBe(idInput(container))
      })

      it('sends a valid typed ID as id_text', async () => {
        const { container } = await ready()
        precheckAttempt.mockResolvedValue({ data: { all_pass: true } })
        fireEvent.change(idInput(container), { target: { value: 'A1234567' } })
        await confirmAndWaitForPrecheck()
        expect(precheckAttempt.mock.calls[0][1].id_text).toBe('A1234567')
      })

      it('says the typed ID is not valid when it is rejected again', async () => {
        const { container } = await ready()
        failWith('ID_TEXT_MISSING_OR_INVALID')
        fireEvent.change(idInput(container), { target: { value: 'A1234567' } })
        await confirmAndWaitForPrecheck()
        await waitFor(() => expect(screen.getByText(/The ID number you typed is not valid/)).toBeTruthy())
        expect(screen.queryByText(/could not read the ID number/i)).toBeNull()
      })

      it('clears the photo highlight when the ID is captured with the camera', async () => {
        await ready()
        precheckAttempt.mockRejectedValue({ response: { status: 400, data: { detail: 'Unable to read images' } } })
        await confirmAndWaitForPrecheck()
        await waitFor(() => expect(screen.getByRole('button', { name: 'Upload ID image' }).className).toMatch(/Attention/))
        fireEvent.click(screen.getByRole('button', { name: 'Capture ID photo from live camera' }))
        expect(screen.getByRole('button', { name: 'Upload ID image' }).className).not.toMatch(/Attention/)
        expect(screen.getByRole('button', { name: 'Retake identity photos' }).className).not.toMatch(/Attention/)
      })
    })
  })
})
