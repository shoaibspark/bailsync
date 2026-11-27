import { useState, useEffect } from "react"

/**
 * Debounces a value by the given delay (ms). Returns the last value after the
 * user stops changing it for `delay` milliseconds. Resets the timer on every
 * change.
 */
export function useDebounce<T>(value: T, delay: number): T {
  const [debounced, setDebounced] = useState(value)

  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay)
    return () => clearTimeout(timer)
  }, [value, delay])

  return debounced
}
