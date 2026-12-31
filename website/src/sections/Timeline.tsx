import { useState } from 'react'
import { path, recording } from '../lib/recording'

const rows = recording.series.payments
const START = rows[0][0]
const END = rows[rows.length - 1][0]
const failure = rows.find((r) => r[2] > 0.1)?.[0] ?? 0

const at = (kind: string) => recording.events.find((e) => e.kind === kind)?.at ?? 0
const MOMENTS = [
  { t: START, name: 'Normal', text: 'Each service has its own baseline, learned from recent traffic.' },
  { t: failure, name: 'The database refuses connections', text: 'Errors start in payments. Orders and gateway fail because they depend on it.' },
  { t: 0, name: 'First abnormal minute', text: 'The detector notes it but opens nothing. One slow moment is not an incident.' },
  { t: at('opened'), name: 'Incident opened', text: 'The metrics stayed abnormal for over a minute. Six anomalies become one incident, named after payments.' },
  { t: at('investigation'), name: 'Evidence ready', text: 'Logs, metrics, deployments, dependencies and similar past incidents, in order.' },
  { t: at('recovered'), name: 'Recovery noted', text: 'Every linked metric is back in its normal range. A person still decides when it is resolved.' },
]

const x = (t: number) => ((t - START) / (END - START)) * 1000
const top = Math.max(...rows.map((r) => r[1])) * 1.1
const y = (v: number) => 210 - (v / top) * 200

export function Timeline() {
  const [t, setT] = useState(at('opened'))
  const current = [...MOMENTS].reverse().find((m) => m.t <= t) ?? MOMENTS[0]
  const row = rows.reduce((a, b) => (Math.abs(b[0] - t) < Math.abs(a[0] - t) ? b : a))
  const relative = t - failure
  return (
    <section className="border-t border-line bg-second py-24 md:py-32">
      <div className="wrap">
        <div className="grid gap-6 lg:grid-cols-2 lg:items-end">
          <h2>How it works, second by second</h2>
          <p className="max-w-[34rem] text-lg text-soft lg:justify-self-end">This is one recorded run. Drag through it to see what the system knew at each moment.</p>
        </div>
        <div className="mt-14">
          <div className="relative">
            <svg viewBox="0 0 1000 220" className="h-44 w-full md:h-56" preserveAspectRatio="none" aria-hidden="true">
              <path d={path(rows, (r) => x(r[0]), (r) => y(r[1]))} fill="none" stroke="#3a4459" strokeWidth="2" vectorEffect="non-scaling-stroke" />
              <path d={path(rows.filter((r) => r[0] <= t), (r) => x(r[0]), (r) => y(r[1]))} fill="none" stroke="#537bff" strokeWidth="2.5" vectorEffect="non-scaling-stroke" />
              {MOMENTS.slice(1).map((m) => (
                <line key={m.name} x1={x(m.t)} x2={x(m.t)} y1="0" y2="220" stroke={m.t <= t ? '#6b7689' : '#252c3a'} vectorEffect="non-scaling-stroke" />
              ))}
            </svg>
            <input
              type="range"
              min={START}
              max={END}
              step={5}
              value={t}
              onChange={(e) => setT(Number(e.target.value))}
              aria-label="Time in the recording"
              aria-valuetext={`${relative >= 0 ? `${relative} seconds after` : `${-relative} seconds before`} the failure began: ${current.name}`}
              className="mt-3 h-11 w-full cursor-pointer accent-accent"
            />
          </div>
          <div className="mt-4 grid min-h-36 gap-6 md:grid-cols-[14rem_minmax(0,1fr)]">
            <dl className="font-mono text-[13px] leading-6 tabular-nums">
              <div className="flex justify-between gap-4">
                <dt className="text-soft">Since failure</dt>
                <dd>{relative < 0 ? 'not yet' : `${relative} s`}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-soft">p95 latency</dt>
                <dd>{row[1]} ms</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-soft">Error rate</dt>
                <dd className={row[2] > 0.05 ? 'text-bad' : ''}>{Math.round(row[2] * 100)}%</dd>
              </div>
            </dl>
            <div className="md:border-l md:border-line md:pl-8">
              <p className="font-display text-2xl font-medium">{current.name}</p>
              <p className="mt-2 max-w-[36rem] text-lg text-soft">{current.text}</p>
            </div>
          </div>
          <p className="mt-6 text-[13px] text-soft">Recorded simulation: a database failure in the payments service of the sample shop.</p>
        </div>
      </div>
    </section>
  )
}
