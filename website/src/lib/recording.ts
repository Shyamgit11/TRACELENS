import data from '../data/recording.json'

/** One real run of the sample shop: a simulated database failure in the payments service. */
export const recording = data as unknown as {
  series: Record<string, [t: number, p95: number, errors: number, rps: number][]>
  links: [string, string][]
  incident: { title: string; severity: string; affected_services: string[] }
  anomalies: { service: string; metric: string; observed: number; median: number; at: number }[]
  events: { at: number; kind: string; body: string }[]
  evidence: {
    id: string
    kind: string
    service?: string
    level?: string
    count?: number
    count_in_previous_period?: number
    template?: string
    example?: string
  }[]
}

/** Build an SVG path. `x` and `y` map a data point to the drawing. */
export const path = <T,>(rows: T[], x: (row: T) => number, y: (row: T) => number) =>
  rows.map((row, i) => `${i ? 'L' : 'M'}${x(row).toFixed(1)} ${y(row).toFixed(1)}`).join('')

export const databaseError = recording.evidence.find((e) => e.kind === 'log' && e.service === 'payments')
