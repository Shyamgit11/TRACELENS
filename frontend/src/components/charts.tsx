import { useState } from 'react'
import {
  Area,
  AreaChart,
  CartesianGrid,
  Line,
  LineChart,
  ReferenceArea,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import type { Anomaly, Point } from '../types'
import { shortTime, time } from '../utils/format'

export interface Line_ {
  key: keyof Point
  name: string
  color: string
  dashed?: boolean
}

interface Props {
  points: Point[]
  lines: Line_[]
  format: (n: number) => string
  label: string
  area?: boolean
  height?: number
  /** Periods to shade, from detected anomalies. */
  marks?: Anomaly[]
  /** Called with start and end when the person drags across the chart. */
  onSelect?: (start: number, end: number) => void
}

/** Several services can be abnormal at once. Overlapping periods become one shaded area. */
export function merge(marks: Pick<Anomaly, 'detected_at' | 'last_seen_at'>[], first: number, last: number) {
  const periods = marks
    .map((a) => [Math.max(first, Date.parse(a.detected_at) - 30_000), Math.min(last, Date.parse(a.last_seen_at))])
    .filter(([start, end]) => end > start)
    .sort((a, b) => a[0] - b[0])
  const merged: number[][] = []
  for (const [start, end] of periods) {
    const previous = merged.at(-1)
    if (previous && start <= previous[1]) previous[1] = Math.max(previous[1], end)
    else merged.push([start, end])
  }
  return merged
}

/** One measure, one axis. Dragging selects a time range for the whole page. */
export function TimeChart({ points, lines, format, label, area, height = 168, marks = [], onSelect }: Props) {
  const [drag, setDrag] = useState<[number, number] | null>(null)
  const data = points.map((p) => ({ ...p, t: new Date(p.ts).getTime() }))
  const hasData = data.some((d) => lines.some((l) => d[l.key] != null))
  if (!hasData) {
    return (
      <div style={{ height }} className="grid place-items-center text-[13px] text-soft">
        No data in this time range
      </div>
    )
  }
  const Chart = area ? AreaChart : LineChart
  const first = data[0].t
  const last = data[data.length - 1].t
  const at = (e: { activeLabel?: string | number }) => (e.activeLabel == null ? null : Number(e.activeLabel))
  const latest = [...data].reverse().find((d) => d[lines[0].key] != null)

  return (
    <div>
      <div className="mb-1 flex flex-wrap gap-x-4 gap-y-1 text-xs text-soft">
        {lines.length > 1 &&
          lines.map((l) => (
            <span key={l.key} className="inline-flex items-center gap-1.5">
              <svg width="14" height="4" aria-hidden>
                <line x1="0" x2="14" y1="2" y2="2" stroke={l.color} strokeWidth="2" strokeDasharray={l.dashed ? '3 2' : ''} />
              </svg>
              {l.name}
            </span>
          ))}
        {marks.length > 0 && (
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-3 border-x border-bad/70 bg-bad/20" aria-hidden />
            Anomaly
          </span>
        )}
      </div>
      <div
        role="img"
        aria-label={`${label}. Latest value: ${latest ? format(latest[lines[0].key] as number) : 'none'}.`}
        className="select-none"
      >
        <ResponsiveContainer width="100%" height={height}>
          <Chart
            data={data}
            margin={{ top: 4, right: 4, bottom: 0, left: 0 }}
            onMouseDown={(e) => {
              const t = at(e)
              if (onSelect && t) setDrag([t, t])
            }}
            onMouseMove={(e) => {
              const t = at(e)
              if (drag && t) setDrag([drag[0], t])
            }}
            onMouseUp={() => {
              if (drag && Math.abs(drag[1] - drag[0]) >= 20_000) onSelect?.(Math.min(...drag), Math.max(...drag))
              setDrag(null)
            }}
            onMouseLeave={() => setDrag(null)}
          >
            <CartesianGrid vertical={false} stroke="#252c3a" />
            <XAxis
              dataKey="t"
              type="number"
              domain={['dataMin', 'dataMax']}
              tickFormatter={shortTime}
              tick={{ fill: '#9aa4b5', fontSize: 11 }}
              stroke="#252c3a"
              tickLine={false}
              minTickGap={48}
            />
            <YAxis
              width={52}
              tickFormatter={format}
              tick={{ fill: '#9aa4b5', fontSize: 11 }}
              axisLine={false}
              tickLine={false}
              tickCount={4}
              // A line that stays at zero needs a scale too. 10% or 1 unit is small enough to read.
              domain={[0, (max: number) => (max > 0 ? max : area && label === 'Error rate' ? 0.1 : 1)]}
            />
            {merge(marks, first, last).map(([start, end]) => (
              <ReferenceArea key={start} x1={start} x2={end} fill="#f87171" fillOpacity={0.12} stroke="#f87171" strokeOpacity={0.4} />
            ))}
            {drag && <ReferenceArea x1={drag[0]} x2={drag[1]} fill="#537bff" fillOpacity={0.2} />}
            <Tooltip
              cursor={{ stroke: '#6b7689' }}
              isAnimationActive={false}
              content={({ active, payload, label: t }) =>
                active && payload?.length ? (
                  <div className="rounded-md border border-line bg-raised px-2.5 py-2 text-xs shadow-lg shadow-black/40">
                    <p className="mb-1 text-soft">{time(Number(t))}</p>
                    {payload.map((p) => (
                      <p key={String(p.dataKey)} className="num flex justify-between gap-4">
                        <span className="inline-flex items-center gap-1.5">
                          <span className="h-0.5 w-2.5" style={{ background: p.color }} />
                          {p.name}
                        </span>
                        {format(Number(p.value))}
                      </p>
                    ))}
                  </div>
                ) : null
              }
            />
            {lines.map((l) =>
              area ? (
                <Area
                  key={l.key}
                  dataKey={l.key}
                  name={l.name}
                  stroke={l.color}
                  fill={l.color}
                  fillOpacity={0.12}
                  strokeWidth={2}
                  isAnimationActive={false}
                  connectNulls={false}
                />
              ) : (
                <Line
                  key={l.key}
                  dataKey={l.key}
                  name={l.name}
                  stroke={l.color}
                  strokeWidth={2}
                  strokeDasharray={l.dashed ? '4 3' : undefined}
                  dot={false}
                  isAnimationActive={false}
                  connectNulls={false}
                />
              ),
            )}
          </Chart>
        </ResponsiveContainer>
      </div>
    </div>
  )
}
