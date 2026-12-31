const dash = '–'

export const number = (n: number | null | undefined) =>
  n == null ? dash : new Intl.NumberFormat('en', { maximumFractionDigits: 0 }).format(n)

export const compact = (n: number | null | undefined) =>
  n == null ? dash : new Intl.NumberFormat('en', { notation: 'compact' }).format(n)

export function percent(fraction: number | null | undefined): string {
  if (fraction == null) return dash
  const p = fraction * 100
  return `${p === 0 || p >= 10 ? p.toFixed(0) : p.toFixed(p < 1 ? 2 : 1)}%`
}

export function duration(ms: number | null | undefined): string {
  if (ms == null) return dash
  if (ms >= 1000) return `${(ms / 1000).toFixed(ms >= 10000 ? 0 : 2)} s`
  return `${ms.toFixed(ms < 10 ? 1 : 0)} ms`
}

export const time = (value: string | number) =>
  new Date(value).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' })

export const shortTime = (value: string | number) =>
  new Date(value).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })

export const dateTime = (value: string | number) =>
  new Date(value).toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })

export function ago(value: string | null | undefined, now = Date.now()): string {
  if (!value) return 'never'
  const s = Math.max(0, Math.round((now - new Date(value).getTime()) / 1000))
  if (s < 60) return `${s}s ago`
  if (s < 3600) return `${Math.floor(s / 60)}m ago`
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`
  return `${Math.floor(s / 86400)}d ago`
}

export function span(from: string, to: string | null): string {
  const s = Math.round(((to ? new Date(to).getTime() : Date.now()) - new Date(from).getTime()) / 1000)
  if (s < 60) return `${s}s`
  if (s < 3600) return `${Math.floor(s / 60)}m ${s % 60}s`
  return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`
}

export const metricName: Record<string, string> = {
  latency_p95: 'p95 latency',
  request_rate: 'Request rate',
  error_rate: 'Error rate',
  cpu: 'CPU',
  memory: 'Memory',
}

export function metricValue(metric: string, value: number | null | undefined): string {
  if (value == null) return dash
  if (metric === 'error_rate') return percent(value)
  if (metric === 'latency_p95') return duration(value)
  if (metric === 'request_rate') return `${value.toFixed(1)}/s`
  return `${value.toFixed(0)}%`
}

/** Relative change, or null when there is nothing meaningful to compare with. */
export const change = (now: number | null | undefined, before: number | null | undefined) =>
  now == null || !before ? null : (now - before) / before
