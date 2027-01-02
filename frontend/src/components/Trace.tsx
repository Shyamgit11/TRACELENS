import { type PointerEvent, useId, useRef } from 'react'
import { useWidth } from '../hooks/useMedia'
import type { Anomaly, Point } from '../types'
import { shortTime, time } from '../utils/format'
import { merge } from './charts'

export interface Signal {
  key: keyof Point
  name: string
  color: string
  dashed?: boolean
}
export interface Mark {
  at: number
  label: string
  color: string
}

/** Lines broken where data is missing, so a gap never looks like a value. */
export function path(points: (readonly [number, number] | null)[]) {
  let pen = false
  return points
    .map((p) => {
      if (!p) {
        pen = false
        return ''
      }
      const text = `${pen ? 'L' : 'M'}${p[0].toFixed(1)} ${p[1].toFixed(1)}`
      pen = true
      return text
    })
    .join('')
}

interface Props {
  points: Point[]
  signals: Signal[]
  label: string
  format: (n: number) => string
  height?: number
  /** Smallest top of the scale, so noise near zero is not blown up. */
  floor?: number
  anomalies?: Anomaly[]
  marks?: Mark[]
  hover: number | null
  onHover: (t: number | null) => void
  onSelect?: (from: number, to: number) => void
  axis?: boolean
}

/** One channel of the recorder. Channels share a cursor, so one moment can be read across all. */
export function Trace({ points, signals, label, format, height = 64, floor = 0, anomalies = [], marks = [], hover, onHover, onSelect, axis }: Props) {
  const box = useRef<HTMLDivElement>(null)
  const width = useWidth(box)
  const drag = useRef<number | null>(null)
  const clip = useId()
  const t = points.map((p) => Date.parse(p.ts))
  const first = t[0] ?? 0
  const last = t.at(-1) ?? 1
  const values = signals.flatMap((s) => points.map((p) => p[s.key] as number | null)).filter((v): v is number => v != null)
  const top = Math.max(floor, ...values) * 1.08 || 1
  const x = (at: number) => ((at - first) / Math.max(1, last - first)) * width
  const y = (v: number) => height - 1 - (v / top) * (height - 4)
  const nearest = hover == null ? -1 : t.reduce((best, at, i) => (Math.abs(at - hover) < Math.abs(t[best] - hover) ? i : best), 0)
  const shown = nearest >= 0 ? points[nearest] : points.findLast((p) => p[signals[0].key] != null)
  const when = (e: PointerEvent) => {
    const r = e.currentTarget.getBoundingClientRect()
    return first + Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) * (last - first)
  }
  const main = shown?.[signals[0].key] as number | null | undefined

  return (
    <div className="min-w-0">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <span className="tag">{label}</span>
        <span className="flex gap-3">
          {signals.length > 1 &&
            signals.slice(1).map((s) => (
              <span key={s.key} className="readout text-xs text-soft">
                <span className="mr-1 inline-block h-0.5 w-2 align-middle" style={{ background: s.color }} />
                {s.name} {shown?.[s.key] == null ? '–' : format(shown[s.key] as number)}
              </span>
            ))}
        </span>
      </div>
      <p className="readout text-lg leading-6">
        {main == null ? '–' : format(main)}
        {signals.length > 1 && <span className="ml-1.5 text-xs text-soft">{signals[0].name}</span>}
      </p>
      <div ref={box} className="relative mt-1">
        {!values.length ? (
          <p className="grid place-items-center border-b border-line text-xs text-soft" style={{ height }}>No data in this range</p>
        ) : (
          <svg
            width="100%"
            height={height}
            role="img"
            aria-label={`${label}. Latest value: ${main == null ? 'none' : format(main)}.`}
            className="block touch-pan-y select-none"
            onPointerMove={(e) => onHover(when(e))}
            onPointerLeave={() => {
              onHover(null)
              drag.current = null
            }}
            onPointerDown={(e) => (drag.current = when(e))}
            onPointerUp={(e) => {
              const end = when(e)
              const start = drag.current
              drag.current = null
              if (start !== null && onSelect && Math.abs(end - start) >= 20_000) onSelect(Math.min(start, end), Math.max(start, end))
            }}
          >
            <clipPath id={clip}>
              <rect width={width} height={height} />
            </clipPath>
            <line x2={width} y1={height - 0.5} y2={height - 0.5} stroke="#1e2a3a" />
            <g clipPath={`url(#${clip})`}>
              {merge(anomalies, first, last).map(([a, b]) => (
                <rect key={a} x={x(a)} width={Math.max(2, x(b) - x(a))} height={height} fill="#ff5368" opacity="0.16" />
              ))}
              {marks.map((m) => (
                <line key={m.at + m.label} x1={x(m.at)} x2={x(m.at)} y2={height} stroke={m.color} strokeDasharray="2 3">
                  <title>{m.label}</title>
                </line>
              ))}
              {[...signals].reverse().map((s) => (
                <path key={s.key} d={path(points.map((p, i) => (p[s.key] == null ? null : [x(t[i]), y(p[s.key] as number)])))} fill="none" stroke={s.color} strokeWidth="1.5" strokeDasharray={s.dashed ? '3 3' : undefined} strokeLinejoin="round" />
              ))}
              {hover !== null && drag.current !== null && <rect x={Math.min(x(drag.current), x(hover))} width={Math.abs(x(hover) - x(drag.current))} height={height} fill="#4d9eff" opacity="0.2" />}
              {nearest >= 0 && <line x1={x(t[nearest])} x2={x(t[nearest])} y2={height} stroke="#9aabc0" strokeWidth="1" />}
            </g>
          </svg>
        )}
      </div>
      {axis && values.length > 0 && (
        <p className="readout mt-1 flex justify-between text-[11px] text-soft">
          <span>{shortTime(first)}</span>
          {nearest >= 0 && <span className="text-ink">{time(t[nearest])}</span>}
          <span>{shortTime(last)}</span>
        </p>
      )}
    </div>
  )
}
