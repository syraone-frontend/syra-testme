// Exam countdown anchored to the server clock.
//
// The deadline is fixed by the server (started_at + time limit). The page works
// out the seconds left from the wall clock on every tick instead of subtracting
// one per tick, so a throttled or suspended tab shows the right time as soon as
// it runs again.

// Seconds left until deadlineMs (>= 0). offsetMs is how far the server clock is
// ahead of this device; a partial second counts as a full one, so 0 means the
// deadline has passed.
export function computeTimeLeft(deadlineMs, offsetMs, nowMs) {
  const serverNowMs = nowMs + (Number(offsetMs) || 0)
  return Math.max(0, Math.ceil((deadlineMs - serverNowMs) / 1000))
}

// Server clock offset (ms) from an HTTP Date header; 0 when the header is
// missing or unreadable (for example when CORS does not expose it).
export function serverOffsetFromDateHeader(dateHeader, nowMs) {
  if (!dateHeader) return 0
  const serverMs = Date.parse(dateHeader)
  return Number.isFinite(serverMs) ? serverMs - nowMs : 0
}
