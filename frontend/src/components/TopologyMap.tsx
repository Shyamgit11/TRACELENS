import clsx from 'clsx'
import { useMedia } from '../hooks/useMedia'
import { depths } from '../scene/model'
import type { Topology } from '../types'
import { duration, percent } from '../utils/format'

const W = 164
const H = 62
const GAP_X = 72
const GAP_Y = 20

/** Column = longest chain of callers, so requests always read from left to right, or from top to
 *  bottom on a narrow screen. */
export function layout(topology: Topology, vertical = false) {
  const { services } = topology
  const depth = depths(topology)
  const columns: string[][] = []
  for (const s of services) (columns[depth.get(s.name) ?? 0] ??= []).push(s.name)
  const filled = columns.filter(Boolean)
  const rows = Math.max(1, ...filled.map((c) => c.length))
  const [along, across] = vertical ? [H + 36, W + 14] : [W + GAP_X, H + GAP_Y]
  const at = new Map<string, { x: number; y: number }>()
  filled.forEach((column, i) => {
    const start = ((rows - column.length) * across) / 2
    column.forEach((name, j) => at.set(name, vertical ? { x: start + j * across, y: i * along } : { x: i * along, y: start + j * across }))
  })
  const [long, wide] = [(Math.max(1, filled.length) - 1) * along, (rows - 1) * across]
  return { at, width: (vertical ? wide : long) + W, height: (vertical ? long : wide) + H }
}

const color = { healthy: '#35d6a0', degraded: '#f2b85b', down: '#ff5368', unknown: '#64748b' }

/** The same information as the 3D scene, for small screens, older devices and keyboards. */
export function TopologyMap({ data, selected, onSelect, order = [] }: { data: Topology; selected?: string; onSelect: (id: string) => void; order?: string[] }) {
  const vertical = useMedia('(max-width: 767px)')
  const { at, width, height } = layout(data, vertical)
  return (
    <div className="max-w-full overflow-x-auto">
      <div className="relative" style={{ width, height }}>
        <svg width={width} height={height} className="absolute inset-0" aria-hidden>
          <defs>
            <marker id="arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto">
              <path d="M0 0L8 4L0 8z" fill="#64748b" />
            </marker>
          </defs>
          {data.links.map(({ caller, callee }) => {
            const a = at.get(caller)
            const b = at.get(callee)
            if (!a || !b) return null
            const [x1, y1, x2, y2] = vertical ? [a.x + W / 2, a.y + H, b.x + W / 2, b.y - 3] : [a.x + W, a.y + H / 2, b.x - 3, b.y + H / 2]
            const [mx, my] = [(x1 + x2) / 2, (y1 + y2) / 2]
            const affected = order.includes(caller) && order.includes(callee)
            return (
              <path
                key={`${caller}-${callee}`}
                d={vertical ? `M${x1} ${y1}C${x1} ${my} ${x2} ${my} ${x2} ${y2}` : `M${x1} ${y1}C${mx} ${y1} ${mx} ${y2} ${x2} ${y2}`}
                fill="none"
                stroke={affected ? '#ff5368' : '#3d6ea8'}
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
              className={clsx('absolute border-l-2 bg-panel px-3 text-left transition-colors hover:bg-raised', selected === s.id && 'outline outline-accent')}
              style={{ left: p?.x, top: p?.y, width: W, height: H, borderColor: color[s.status] }}
            >
              <span className="flex items-baseline justify-between gap-2 font-medium">
                <span className="truncate">{s.name}</span>
                <span className="text-[11px] font-normal" style={{ color: color[s.status] }}>{s.status}</span>
              </span>
              <span className="readout mt-0.5 block text-xs text-soft">
                {duration(s.p95_ms)} p95, {percent(s.error_rate)} err
              </span>
            </button>
          )
        })}
      </div>
    </div>
  )
}
