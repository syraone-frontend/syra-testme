const DEFAULT_RETRY_AFTER_SECONDS = 60

// Seconds the learner should wait after a 429; null for any other error.
export function readRetryAfterSeconds(err) {
  if (err?.response?.status !== 429) return null
  const seconds = parseInt(err.response.headers?.['retry-after'], 10)
  return Number.isFinite(seconds) && seconds > 0 ? seconds : DEFAULT_RETRY_AFTER_SECONDS
}
