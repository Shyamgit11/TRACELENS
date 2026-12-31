import clsx from 'clsx'
import type { Topology } from '../types'
import { duration, percent } from '../utils/format'

const W = 172
const H = 62
const GAP_X = 72
const GAP_Y = 20

/** Column = longest chain of callers, so requests always read from left to right. */
export function layout({ services, links }: Topology) {
  const depth = new Map(services.map((s) => [s.name, 0]))
  // One pass per service is enough for the longest chain. A cycle simply stops growing.
  for (let i = 0; i < services.length; i++) {
    for (const { caller, callee } of links) {
      const next = Math.min((depth.get(caller) ?? 0) + 1, services.length - 1)
      if (next > (depth.get(callee) ?? 0)) depth.set(callee, next)
    }
  }
  const columns: string[][] = []
  for (const s of services) (columns[depth.get(s.name) ?? 0] ??= []).push(s.name)
  const filled = columns.filter(Boolean)
  const rows = Math.max(1, ...filled.map((c) => c.length))
  const height = rows * H + (rows - 1) * GAP_Y
  const at = new Map<string, { x: number; y: number }>()
  filled.forEach((column, i) => {
    const top = (height - (column.length * H + (column.length - 1) * GAP_Y)) / 2
    column.forEach((name, j) => at.set(name, { x: i * (W + GAP_X), y: top + j * (H + GAP_Y) }))
  })
  return { at, width: Math.max(1, filled.length) * (W + GAP_X) - GAP_X, height }
}

export function TopologyMap({ data, selected, onSelect }: { data: Topology; selected?: string; onSelect: (id: string) => void }) {
  const { at, width, height } = layout(data)
  const color = { healthy: '#34d399', degraded: '#fbbf24', down: '#f87171', unknown: '#6b7689' }
  const status = new Map(data.services.map((s) => [s.name, s.status]))
  return (
    <div className="overflow-x-auto">
      <div className="relative" style={{ width, height }}>
        <svg width={width} height={height} className="absolute inset-0" aria-hidden>
          <defs>
            <marker id="arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto">
              <path d="M0 0L8 4L0 8z" fill="#6b7689" />
            </marker>
          </defs>
          {data.links.map(({ caller, callee }) => {
            const a = at.get(caller)
            const b = at.get(callee)
            if (!a || !b) return null
            const x1 = a.x + W
            const y1 = a.y + H / 2
            const x2 = b.x - 3
            const y2 = b.y + H / 2
            const mid = (x1 + x2) / 2
            const troubled = status.get(caller) !== 'healthy' && status.get(callee) !== 'healthy'
            return (
              <path
                key={`${caller}-${callee}`}
                d={`M${x1} ${y1}C${mid} ${y1} ${mid} ${y2} ${x2} ${y2}`}
                fill="none"
                stroke={troubled ? '#fbbf24' : '#6b7689'}
                strokeWidth="1.5"
                markerEnd="url(#arrow)"
              />
            )
          })}
        </svg>
        {data.services.map((s) => {
          const p = at.get(s.name)
          return (
            <button
              key={s.id}
              type="button"
              onClick={() => onSelect(s.id)}
              aria-pressed={selected === s.id}
              className={clsx(
                'absolute rounded-md border bg-raised px-3 text-left transition-colors hover:border-edge',
                selected === s.id ? 'border-accent' : 'border-line',
              )}
              style={{ left: p?.x, top: p?.y, width: W, height: H }}
            >
              <span className="flex items-center gap-2 font-medium">
                <span className="size-2 shrink-0 rounded-full" style={{ background: color[s.status] }} aria-hidden />
                <span className="truncate">{s.name}</span>
                <span className="sr-only">{s.status}</span>
              </span>
              <span className="num mt-0.5 block text-xs text-soft">
                {duration(s.p95_ms)} p95, {percent(s.error_rate)} errors
              </span>
            </button>
          )
        })}
      </div>
    </div>
  )
}
