import { useRef, useState } from 'react'
import { useWidth } from '../hooks/useMedia'
import type { Heatmap } from '../types'
import { duration, number, shortTime, time } from '../utils/format'

const HEIGHT = 234
/** From the colour of the page to ice, on a log scale, so rare slow requests stay visible. */
const shade = (share: number) => `color-mix(in oklab, #0f2138 ${100 - share * 100}%, ${share > 0.5 ? '#9df1ff' : '#4d9eff'})`

/** Every request by time and latency. Percentiles hide two groups of users; this does not. */
export function Spectrum({ data }: { data: Heatmap }) {
  const box = useRef<HTMLDivElement>(null)
  const width = useWidth(box)
  const [over, setOver] = useState<[number, number] | null>(null)
  const { rows, bounds_ms: bounds, step_seconds: step } = data
  if (!rows.length) return <p className="grid h-40 place-items-center text-[13px] text-soft">No requests in this time range</p>
  const used = rows.reduce((top, r) => Math.max(top, r.counts.findLastIndex((c) => c > 0)), 0)
  const shown = Math.min(bounds.length, Math.max(used + 1, 8)) + 1
  const first = Date.parse(rows[0].ts)
  const last = Date.parse(rows.at(-1)?.ts ?? rows[0].ts) + step * 1000
  const left = 58
  const w = Math.max(1, width - left)
  const x = (t: number) => left + ((t - first) / (last - first)) * w
  const h = HEIGHT / shown
  const most = Math.log1p(Math.max(...rows.flatMap((r) => r.counts)))
  const name = (b: number) => (b < bounds.length ? `up to ${duration(bounds[b])}` : `over ${duration(bounds.at(-1))}`)
  const cell = over && rows[over[0]]
  return (
    <div ref={box}>
      <svg width="100%" height={HEIGHT + 20} role="img" aria-label="Number of requests by time and latency" onPointerLeave={() => setOver(null)}>
        {rows.map((r, i) =>
          r.counts.slice(0, shown).map((c, b) =>
            c > 0 ? (
              // biome-ignore lint: buckets have a fixed order
              <rect key={b} x={x(Date.parse(r.ts))} y={HEIGHT - (b + 1) * h} width={Math.max(1, (w * step * 1000) / (last - first) - 0.6)} height={h - 1} fill={shade(Math.log1p(c) / most)} stroke={over?.[0] === i && over[1] === b ? '#eef4fc' : 'none'} onPointerEnter={() => setOver([i, b])} />
            ) : null,
          ),
        )}
        {bounds.slice(0, shown - 1).map((b, i) => (i % 2 === 0 ? <text key={b} x={left - 8} y={HEIGHT - (i + 1) * h + 1} dominantBaseline="middle" textAnchor="end" fill="#9aabc0" fontSize="11" fontFamily="var(--font-mono)">{duration(b)}</text> : null))}
        <text x={left} y={HEIGHT + 15} fill="#9aabc0" fontSize="11">{shortTime(first)}</text>
        <text x={width} y={HEIGHT + 15} textAnchor="end" fill="#9aabc0" fontSize="11">{shortTime(last)}</text>
      </svg>
      <p className="num mt-1 h-5 text-xs text-soft">
        {cell && over ? `${time(cell.ts)}: ${number(cell.counts[over[1]])} requests took ${name(over[1])}` : 'Brighter means more requests, on a log scale. Point at a cell to read it.'}
      </p>
    </div>
  )
}
