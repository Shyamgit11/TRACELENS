import { useCallback, useState } from 'react'

/** A small preference kept in this browser. It works without storage too: it is then forgotten. */
export function useStored<T>(key: string, fallback: T): [T, (value: T) => void] {
  const [value, setValue] = useState<T>(() => {
    try {
      const saved = localStorage.getItem(key)
      return saved === null ? fallback : (JSON.parse(saved) as T)
    } catch {
      return fallback
    }
  })
  const save = useCallback(
    (next: T) => {
      setValue(next)
      try {
        localStorage.setItem(key, JSON.stringify(next))
      } catch {
        // Nothing to do: the choice lasts until the page is closed.
      }
    },
    [key],
  )
  return [value, save]
}
