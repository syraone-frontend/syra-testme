import { describe, expect, it, vi } from 'vitest'

import {
  NON_VIOLATION_EVENT_TYPES,
  isViolationEvent,
  translateEventType,
  translateRecordingSource,
  translateSeverity,
  translateUploadStatusLabel,
} from './proctoringLabels'

describe('translateUploadStatusLabel', () => {
  it('maps each backend label to its locale key', () => {
    const t = (key) => `t:${key}`
    expect(translateUploadStatusLabel('Upload complete', t)).toBe('t:admin_proctoring_tab_upload_complete')
    expect(translateUploadStatusLabel('Upload failed', t)).toBe('t:admin_proctoring_tab_upload_failed')
    expect(translateUploadStatusLabel('Not uploaded', t)).toBe('t:admin_proctoring_tab_not_uploaded')
    expect(translateUploadStatusLabel('Waiting to upload', t)).toBe('t:admin_proctoring_tab_waiting_upload')
    expect(translateUploadStatusLabel('Uploading in background', t)).toBe('t:admin_proctoring_tab_uploading_background')
    expect(translateUploadStatusLabel('Not started', t)).toBe('t:admin_proctoring_tab_not_started')
  })

  it('returns unknown labels unchanged', () => {
    const t = vi.fn()
    expect(translateUploadStatusLabel('Something new', t)).toBe('Something new')
    expect(translateUploadStatusLabel('', t)).toBe('')
    expect(t).not.toHaveBeenCalled()
  })
})

describe('translateRecordingSource', () => {
  it('localizes camera and screen, leaves others raw', () => {
    const t = (key) => `t:${key}`
    expect(translateRecordingSource('camera', t)).toBe('t:proctor_camera')
    expect(translateRecordingSource('Screen', t)).toBe('t:proctor_screen')
    expect(translateRecordingSource('mic', t)).toBe('mic')
  })
})

describe('isViolationEvent', () => {
  it('exposes the non-violation set', () => {
    expect([...NON_VIOLATION_EVENT_TYPES].sort()).toEqual([
      'ATTEMPT_PAUSED',
      'ATTEMPT_RESUMED',
      'AUTO_SUBMITTED_TIMEOUT',
      'CERTIFICATE_REVIEW_APPROVED',
      'CERTIFICATE_REVIEW_REJECTED',
      'FACE_MATCH_RECOVERED',
      'FACE_REAPPEARED',
    ])
  })

  it('is false for VIDEO_* and the non-violation set, true otherwise', () => {
    expect(isViolationEvent({ event_type: 'VIDEO_UPLOAD_FAILED' })).toBe(false)
    expect(isViolationEvent({ event_type: 'video_saved' })).toBe(false)
    expect(isViolationEvent({ event_type: 'AUTO_SUBMITTED_TIMEOUT' })).toBe(false)
    expect(isViolationEvent({ event_type: 'CERTIFICATE_REVIEW_REJECTED' })).toBe(false)
    expect(isViolationEvent({ event_type: 'EYE_MOVEMENT' })).toBe(true)
    expect(isViolationEvent({})).toBe(true)
  })
})

describe('translateEventType', () => {
  it('maps known event types to their locale keys', () => {
    const t = vi.fn((key) => `translated:${key}`)
    expect(translateEventType('FACE_MISMATCH', t)).toBe('translated:admin_wizard_alert_face_mismatch')
    expect(translateEventType('TAB_SWITCH', t)).toBe('translated:admin_wizard_alert_tab_switch')
    expect(translateEventType('SCREEN_SHARE_LOST', t)).toBe('translated:proctor_event_SCREEN_SHARE_LOST')
  })

  it('aliases FORBIDDEN_OBJECT to FORBIDDEN_OBJ locale key', () => {
    const t = vi.fn((key) => key)
    expect(translateEventType('FORBIDDEN_OBJECT', t)).toBe('admin_wizard_alert_forbidden_obj')
    expect(translateEventType('FORBIDDEN_OBJ', t)).toBe('admin_wizard_alert_forbidden_obj')
  })

  it('normalizes whitespace and lowercase before lookup', () => {
    const t = (key) => key
    expect(translateEventType('  face mismatch  ', t)).toBe('admin_wizard_alert_face_mismatch')
    expect(translateEventType('tab_switch', t)).toBe('admin_wizard_alert_tab_switch')
  })

  it('falls back to a humanized string for unknown event types', () => {
    const t = vi.fn()
    expect(translateEventType('SOMETHING_ELSE', t)).toBe('SOMETHING ELSE')
    expect(t).not.toHaveBeenCalled()
  })

  it('returns falsy input unchanged', () => {
    const t = vi.fn()
    expect(translateEventType('', t)).toBe('')
    expect(translateEventType(null, t)).toBe(null)
    expect(translateEventType(undefined, t)).toBe(undefined)
  })
})

describe('translateSeverity', () => {
  it('maps known severities to locale keys', () => {
    const t = (key) => `t:${key}`
    expect(translateSeverity('HIGH', t)).toBe('t:proctor_severity_high')
    expect(translateSeverity('medium', t)).toBe('t:proctor_severity_medium')
    expect(translateSeverity('Low', t)).toBe('t:proctor_severity_low')
  })

  it('returns the raw severity when unknown', () => {
    const t = vi.fn()
    expect(translateSeverity('CRITICAL', t)).toBe('CRITICAL')
    expect(t).not.toHaveBeenCalled()
  })

  it('returns falsy input unchanged', () => {
    const t = vi.fn()
    expect(translateSeverity('', t)).toBe('')
    expect(translateSeverity(null, t)).toBe(null)
  })
})
