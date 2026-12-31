import { useMemo } from 'react'
import { useSearchParams } from 'react-router'

export const RANGES = { '15m': 15, '30m': 30, '1h': 60, '3h': 180, '12h': 720, '24h': 1440, '7d': 10080 }
export type RangeKey = keyof typeof RANGES

/** The time range and environment live in the URL, so every view can be shared, and moving from a
 *  chart to its logs keeps the same window. */
export function useRange() {
  const [search, setSearch] = useSearchParams()
  const from = search.get('from')
  const to = search.get('to')
  const preset = (search.get('range') ?? '30m') as RangeKey
  const minutes = RANGES[preset] ?? 30
  const environment = search.get('env') ?? undefined
  const fixed = Boolean(from && to)

  return useMemo(() => {
    const update = (changes: Record<string, string | null>) =>
      setSearch((old) => {
        const next = new URLSearchParams(old)
        for (const [key, value] of Object.entries(changes)) {
          if (value) next.set(key, value)
          else next.delete(key)
        }
        return next
      })
    return {
      /** Identifies the range in query keys. */
      key: `${fixed ? `${from}|${to}` : preset}|${environment ?? ''}`,
      preset,
      environment,
      fixed: fixed ? { from: from as string, to: to as string } : null,
      minutes,
      /** Relative ranges are worked out when the request is made, so they move with time. */
      params: () => ({
        from: fixed ? from : new Date(Date.now() - minutes * 60_000).toISOString(),
        to: fixed ? to : new Date().toISOString(),
        environment,
      }),
      setPreset: (range: RangeKey) => update({ range, from: null, to: null }),
      setFixed: (start: number, end: number) =>
        update({ from: new Date(start).toISOString(), to: new Date(end).toISOString() }),
      setEnvironment: (env: string | null) => update({ env }),
    }
  }, [fixed, from, to, preset, minutes, environment, setSearch])
}

/** Keep the range and environment when moving to another page. */
export function useKeep() {
  const [search] = useSearchParams()
  return (path: string, extra: Record<string, string> = {}) => {
    const next = new URLSearchParams()
    for (const key of ['range', 'from', 'to', 'env']) {
      const value = search.get(key)
      if (value) next.set(key, value)
    }
    for (const [key, value] of Object.entries(extra)) next.set(key, value)
    const text = next.toString()
    return text ? `${path}?${text}` : path
  }
}
