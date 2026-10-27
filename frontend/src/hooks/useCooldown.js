import { useCallback, useEffect, useRef, useState } from 'react'

// Whole-second countdown; start(seconds) (re)arms it, the interval is cleared on unmount.
export default function useCooldown() {
  const [secondsLeft, setSecondsLeft] = useState(0)
  const timerRef = useRef(null)

  const clear = useCallback(() => {
    if (timerRef.current !== null) {
      clearInterval(timerRef.current)
      timerRef.current = null
    }
  }, [])

  const start = useCallback((seconds) => {
    clear()
    const total = Math.max(0, Math.floor(Number(seconds) || 0))
    setSecondsLeft(total)
    if (total === 0) return
    timerRef.current = setInterval(() => {
      setSecondsLeft((current) => {
        if (current <= 1) {
          clear()
          return 0
        }
        return current - 1
      })
    }, 1000)
  }, [clear])

  useEffect(() => clear, [clear])

  return { secondsLeft, start }
}
