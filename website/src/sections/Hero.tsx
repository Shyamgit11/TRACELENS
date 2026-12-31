import { Play } from 'lucide-react'
import { GitHubMark, primary, secondary } from '../components/ui'
import { databaseError, path, recording } from '../lib/recording'
import { site } from '../lib/site'

const W = 900
const H = 560
const COLUMNS = 78
type Row = [number, number, number, number]

/** Latency and request rate of every service, from the recording. They stay grey. */
const quiet = (() => {
  const lines: number[][] = []
  for (const rows of Object.values(recording.series) as Row[][]) {
    for (const [column, scale] of [
      [3, 1],
      [1, 1],
    ]) {
      const values = rows.map((r) => r[column] * scale)
      const base = [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] || 1
      // Only the ordinary part of each line: the failure itself belongs to the blue one.
      lines.push(values.map((v) => Math.max(-1, Math.min(1, (v - base) / (base * 0.35)))))
    }
  }
  return lines
})()

const spike = (() => {
  const rows = recording.series.payments as Row[]
  const top = Math.max(...rows.map((r) => r[1]))
  return rows.map((r) => r[1] / top)
})()

const x = (i: number) => (i / (COLUMNS - 1)) * 640
const slot = (n: number) => 46 + n * 58
const LANE = 5

export function Hero({ onWatch }: { onWatch: () => void }) {
  return (
    <section className="relative overflow-hidden">
      <div className="wrap grid items-center lg:min-h-[43rem] lg:grid-cols-[minmax(0,33rem)_1fr]">
        <div className="relative z-10 pt-14 pb-6 lg:py-24">
          <p className="font-mono text-[13px] text-soft">OPEN-SOURCE OBSERVABILITY PLATFORM</p>
          <h1 className="mt-6 text-[clamp(2.6rem,1.6rem+4.2vw,4.5rem)] leading-[1.02] tracking-[-0.035em]">
            Every signal
            <br />
            tells a story.
            <br />
            Find the one
            <br />
            that matters.
          </h1>
          <p className="mt-7 max-w-[27rem] text-lg leading-relaxed text-soft md:text-xl">{site.description}</p>
          <div className="mt-9 flex flex-wrap gap-3">
            <a href={site.repo} className={primary}>
              <GitHubMark />
              Explore GitHub
            </a>
            <button type="button" className={secondary} onClick={onWatch}>
              <Play size={16} aria-hidden="true" />
              Watch product demo
            </button>
          </div>
        </div>
        <SignalField />
      </div>
    </section>
  )
}

function SignalField() {
  const peak = spike.indexOf(1)
  const y = slot(LANE)
  const signal = path(
    spike.map((v, i) => [i, v]),
    ([i]) => x(i),
    ([, v]) => y + 16 - v * 178,
  )
  return (
    <figure className="relative -mx-5 lg:absolute lg:top-1/2 lg:left-[calc(50%-8.5rem)] lg:mx-0 lg:w-[max(56rem,58vw)] lg:-translate-y-1/2">
      <svg viewBox={`0 0 ${W} ${H}`} className="block w-full max-lg:w-[150%]" role="img" aria-label="Many quiet telemetry lines. One spikes, and is followed to the service and the log line behind it.">
        <g fill="none" strokeWidth="1.25" className="drift">
          {quiet.map((line, n) => {
            const row = n >= LANE ? n + 1 : n
            return (
              <path
                key={n}
                d={path(line.map((v, i) => [i, v]), ([i]) => x(i), ([, v]) => slot(row) + v * 9)}
                stroke="#2f394c"
              />
            )
          })}
        </g>
        <path d={signal} pathLength={1} className="trace" fill="none" stroke="#537bff" strokeWidth="2.5" strokeLinejoin="round" />
        <g className="later" style={{ animationDelay: '2.1s' }}>
          <circle cx={x(peak)} cy={y - 162} r="6" fill="#090b10" stroke="#f87171" strokeWidth="2.5" />
          <text x={x(peak) + 16} y={y - 172} fill="#f5f7fc" fontSize="15" fontFamily="Inter Variable">
            payments, p95 {Math.max(...(recording.series.payments as Row[]).map((r) => r[1]))} ms
          </text>
        </g>
        <g className="later" style={{ animationDelay: '3s' }} fontFamily="Inter Variable" fontSize="15">
          <path d={`M640 ${y + 5}H676`} stroke="#537bff" strokeWidth="2.5" />
          <path d={`M712 ${y - 23}V${y - 77}M712 ${y - 133}V${y - 187}`} stroke="#6b7689" strokeWidth="1.5" />
          {[
            ['payments', 0, true],
            ['orders', 1, false],
            ['gateway', 2, false],
          ].map(([name, n, source]) => (
            <g key={String(name)}>
              <circle cx="712" cy={y + 5 - Number(n) * 110} r="28" fill="#10141d" stroke={source ? '#537bff' : '#6b7689'} strokeWidth={source ? 2.5 : 1.5} />
              <circle cx="712" cy={y + 5 - Number(n) * 110} r="5" fill={source ? '#f87171' : '#fbbf24'} />
              <text x="752" y={y + 10 - Number(n) * 110} fill={source ? '#f5f7fc' : '#9aa4b5'}>
                {name}
              </text>
            </g>
          ))}
        </g>
      </svg>
      <figcaption className="later mt-2 px-5 lg:absolute lg:top-[73%] lg:left-[42%] lg:mt-0 lg:w-[23rem] lg:px-0" style={{ animationDelay: '3.7s' }}>
        <span className="block rounded-lg border border-line bg-second p-4 font-mono text-[13px] leading-relaxed">
          <span className="text-bad">ERROR</span> <span className="text-soft">payments, {databaseError?.count} times</span>
          <br />
          {databaseError?.example?.split(' (')[0]}
        </span>
        <span className="mt-2 block text-[13px] text-soft">Recorded from a simulated failure in the sample shop.</span>
      </figcaption>
    </figure>
  )
}
